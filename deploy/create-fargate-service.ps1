<#
.SYNOPSIS  Creates or updates the backend as an ECS Express Mode service (Fargate + managed ALB + HTTPS URL on *.ecs.<region>.on.aws).
           Idempotent: re-running with a new -ImageUri or -CorsOrigins rolls out a new revision.
.NOTES     Run with an admin-capable profile. Task role = safehaven-app-task (no keys in the container).
           Creates (if missing): ECS cluster, roles safehaven-ecs-execution and safehaven-ecs-infrastructure, log group.
           Runs ONE task on purpose: the Drone simulator keeps state in memory.
.EXAMPLE   powershell -File deploy\create-fargate-service.ps1
           powershell -File deploy\create-fargate-service.ps1 -CorsOrigins 'http://localhost:5173,https://main.dxxxx.amplifyapp.com'
#>
param(
    [string]$Region = '',
    [string]$Cluster = 'safehaven',
    [string]$ServiceName = 'safehaven-backend',
    [string]$ImageUri = '',
    [string]$CorsOrigins = '',
    [string]$Cpu = '1024',
    [string]$Memory = '2048',
    [int]$Port = 3001,
    [string]$Profile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
if ($Profile) { $env:AWS_PROFILE = $Profile }
$cfg = Get-SafeHavenConfig
if (-not $Region) { $Region = $cfg.region }
$account = $cfg.accountId
if (-not $ImageUri) { if ($cfg.PSObject.Properties['deploy'] -and $cfg.deploy.imageUri) { $ImageUri = $cfg.deploy.imageUri } else { throw 'No -ImageUri and no deploy.imageUri in config. Run create-ecr-and-push.ps1 first.' } }
if (-not $CorsOrigins) {
    $CorsOrigins = 'http://localhost:5173'
    if ($cfg.PSObject.Properties['deploy'] -and $cfg.deploy.PSObject.Properties['amplifyUrl'] -and $cfg.deploy.amplifyUrl) { $CorsOrigins += ',' + $cfg.deploy.amplifyUrl }
}
$taskRoleArn = $cfg.iam.taskRoleArn
$caller = Invoke-Aws sts get-caller-identity
if ($caller.Account -ne $account) { throw "Signed in to account $($caller.Account) but config says $account. Aborting." }

function Ensure-Role([string]$Name, [string]$Principal, [string]$ManagedPolicyArn) {
    if (Invoke-Aws -AllowFail iam get-role --role-name $Name) { Write-Host "Role exists: $Name"; return }
    $trust = @{ Version = '2012-10-17'; Statement = @(@{ Effect = 'Allow'; Principal = @{ Service = $Principal }; Action = 'sts:AssumeRole' }) }
    $f = New-JsonFile $trust
    try { Invoke-Aws iam create-role --role-name $Name --assume-role-policy-document "file://$f" | Out-Null } finally { Remove-Item $f -Force }
    Invoke-Aws iam attach-role-policy --role-name $Name --policy-arn $ManagedPolicyArn | Out-Null
    Write-Host "Created role $Name (waiting for IAM propagation)"; Start-Sleep -Seconds 15
}
Ensure-Role 'safehaven-ecs-execution' 'ecs-tasks.amazonaws.com' 'arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy'
Ensure-Role 'safehaven-ecs-infrastructure' 'ecs.amazonaws.com' 'arn:aws:iam::aws:policy/service-role/AmazonECSInfrastructureRoleforExpressGatewayServices'
$execArn = "arn:aws:iam::${account}:role/safehaven-ecs-execution"
$infraArn = "arn:aws:iam::${account}:role/safehaven-ecs-infrastructure"

$logGroup = "/ecs/$ServiceName"
$lg = Invoke-Aws logs describe-log-groups --log-group-name-prefix $logGroup --region $Region
if (-not ($lg.logGroups | Where-Object { $_.logGroupName -eq $logGroup })) {
    Invoke-Aws logs create-log-group --log-group-name $logGroup --region $Region | Out-Null
    Invoke-Aws logs put-retention-policy --log-group-name $logGroup --retention-in-days 7 --region $Region | Out-Null
    Write-Host "Created log group $logGroup (7 day retention)"
}

$clusters = Invoke-Aws ecs describe-clusters --clusters $Cluster --region $Region
if (-not ($clusters.clusters | Where-Object { $_.status -eq 'ACTIVE' })) {
    Invoke-Aws ecs create-cluster --cluster-name $Cluster --region $Region | Out-Null
    Write-Host "Created ECS cluster $Cluster"
}

$primary = @{
    image = $ImageUri
    containerPort = $Port
    awsLogsConfiguration = @{ logGroup = $logGroup; logStreamPrefix = 'ecs' }
    environment = @(
        @{ name = 'PORT'; value = "$Port" },
        @{ name = 'CORS_ORIGINS'; value = $CorsOrigins },
        @{ name = 'AWS_REGION'; value = $Region }
    )
}
$serviceArn = "arn:aws:ecs:${Region}:${account}:service/$Cluster/$ServiceName"
$existing = Invoke-Aws -AllowFail ecs describe-express-gateway-service --service-arn $serviceArn --region $Region
$isActive = $existing -and $existing.service.status.statusCode -eq 'ACTIVE'

if ($isActive) {
    Write-Host "Service exists, rolling out new revision (image $ImageUri)"
    $req = @{ serviceArn = $serviceArn; executionRoleArn = $execArn; taskRoleArn = $taskRoleArn; healthCheckPath = '/api/health'
              primaryContainer = $primary; cpu = $Cpu; memory = $Memory; scalingTarget = @{ minTaskCount = 1; maxTaskCount = 1 } }
    $f = New-JsonFile $req
    try { Invoke-Aws ecs update-express-gateway-service --cli-input-json "file://$f" --region $Region | Out-Null } finally { Remove-Item $f -Force }
} else {
    Write-Host "Creating Express Mode service $ServiceName"
    $req = @{ serviceName = $ServiceName; cluster = $Cluster; executionRoleArn = $execArn; infrastructureRoleArn = $infraArn; taskRoleArn = $taskRoleArn
              healthCheckPath = '/api/health'; primaryContainer = $primary; cpu = $Cpu; memory = $Memory; cpuArchitecture = 'X86_64'
              scalingTarget = @{ minTaskCount = 1; maxTaskCount = 1 } }
    $f = New-JsonFile $req
    try { Invoke-Aws ecs create-express-gateway-service --cli-input-json "file://$f" --region $Region | Out-Null } finally { Remove-Item $f -Force }
}

# Wait for the HTTPS endpoint to appear and the health check to pass (up to ~10 min).
$endpoint = $null
for ($i = 0; $i -lt 60 -and -not $endpoint; $i++) {
    Start-Sleep -Seconds 10
    $svc = Invoke-Aws -AllowFail ecs describe-express-gateway-service --service-arn $serviceArn --region $Region
    if ($svc) {
        $paths = @($svc.service.activeConfigurations | ForEach-Object { $_.ingressPaths } | Where-Object { $_ })
        if ($paths.Count -gt 0) { $endpoint = $paths[0].endpoint }
    }
}
if (-not $endpoint) { throw "No endpoint yet. Check: aws ecs describe-express-gateway-service --service-arn $serviceArn --region $Region" }
$url = if ($endpoint -match '^https?://') { $endpoint } else { "https://$endpoint" }
Set-DeployConfigValue 'ecsCluster' $Cluster
Set-DeployConfigValue 'ecsServiceArn' $serviceArn
Set-DeployConfigValue 'apiUrl' $url

for ($i = 0; $i -lt 30; $i++) {
    try { $r = Invoke-WebRequest -Uri "$url/api/health" -UseBasicParsing -TimeoutSec 10; if ($r.StatusCode -eq 200) { Write-Host "Healthy: $url/api/health"; return } } catch { }
    Start-Sleep -Seconds 10
}
Write-Warning "Endpoint created but /api/health not yet 200. Check logs in CloudWatch group $logGroup."
