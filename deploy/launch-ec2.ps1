<#
.SYNOPSIS
  Launches a single EC2 t3.medium instance running the full SafeHaven stack.

  What it creates:
    - Security group "safehaven-sg" (ports 22, 80, 8080 open)
    - EC2 t3.medium (Amazon Linux 2023) with userdata that:
        1. Installs Node, Nginx
        2. Clones the repo
        3. Builds the backend (TypeScript → JS)
        4. Builds TWO frontend bundles (public + authority)
        5. Runs backend as a systemd service on port 3001
        6. Runs Nginx:
             port 80   → PUBLIC  (/report only — QR code target)
             port 8080 → AUTHORITY (/console + everything)

  Outputs two URLs and saves them to config/aws.json.

.NOTES
  Requires an AWS CLI profile with ec2:RunInstances, ec2:CreateSecurityGroup,
  ec2:AuthorizeSecurityGroupIngress, ec2:DescribeInstances, ec2:DescribeImages.
  The Soham user does NOT have EC2 permissions — use a profile that does,
  or run the equivalent commands in the AWS Console (see README below).

.EXAMPLE
  powershell -File deploy\launch-ec2.ps1 -AwsProfile default
  powershell -File deploy\launch-ec2.ps1 -AwsProfile admin -KeyName my-keypair
#>
param(
    [string]$Region       = 'us-east-1',
    [string]$InstanceType = 't3.medium',
    [string]$KeyName      = '',       # SSH key name (optional — not needed for the deploy itself)
    [string]$AwsProfile   = 'default'
)
$ErrorActionPreference = 'Stop'
$P = @('--region', $Region, '--profile', $AwsProfile)

# ── Read secrets from backend/.env ────────────────────────────────────────
$envFile = Join-Path $PSScriptRoot '..\backend\.env'
if (-not (Test-Path $envFile)) { throw "backend/.env not found - create it first (see backend/.env.example)." }
$envVars = @{}
foreach ($line in Get-Content $envFile) {
    if ($line -match '^([A-Z_][A-Z0-9_]*)=(.+)$') { $envVars[$Matches[1]] = $Matches[2].Trim() }
}
$awsKey    = $envVars['AWS_ACCESS_KEY_ID']
$awsSecret = $envVars['AWS_SECRET_ACCESS_KEY']
$llmUrl    = $envVars['LLM_BASE_URL']
$llmModel  = $envVars['LLM_MODEL_ID']
if (-not $awsKey -or -not $awsSecret) { throw "AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY missing in backend/.env" }

# ── AMI: latest Amazon Linux 2023 x86_64 ─────────────────────────────────
Write-Host "Finding latest Amazon Linux 2023 AMI..."
$ami = (aws ec2 describe-images @P `
    --owners amazon `
    --filters "Name=name,Values=al2023-ami-*-x86_64" "Name=state,Values=available" `
    --query "sort_by(Images,&CreationDate)[-1].ImageId" `
    --output text 2>&1).Trim()
if ($ami -notmatch '^ami-') { throw "Could not resolve AMI: $ami" }
Write-Host "AMI: $ami"

# ── Security group ────────────────────────────────────────────────────────
$sgName = 'safehaven-sg'
$sgId = (aws ec2 describe-security-groups @P `
    --filters "Name=group-name,Values=$sgName" `
    --query "SecurityGroups[0].GroupId" --output text 2>&1).Trim()

if ($sgId -eq 'None' -or $sgId -notmatch '^sg-') {
    Write-Host "Creating security group '$sgName'..."
    $sgId = (aws ec2 create-security-group @P `
        --group-name $sgName `
        --description "SafeHaven: 80=public, 8080=authority, 22=SSH" `
        --query GroupId --output text 2>&1).Trim()
    foreach ($port in @(22, 80, 8080)) {
        aws ec2 authorize-security-group-ingress @P `
            --group-id $sgId --protocol tcp --port $port --cidr 0.0.0.0/0 2>&1 | Out-Null
    }
    Write-Host "Created SG: $sgId"
} else {
    Write-Host "Reusing existing SG: $sgId"
}

# ── Userdata: substitute placeholders ─────────────────────────────────────
$udTemplate = Get-Content (Join-Path $PSScriptRoot 'ec2-userdata.sh') -Raw
$ud = $udTemplate `
    -replace '__AWS_ACCESS_KEY_ID__',     $awsKey `
    -replace '__AWS_SECRET_ACCESS_KEY__', $awsSecret `
    -replace '__LLM_BASE_URL__',          $llmUrl `
    -replace '__LLM_MODEL_ID__',          $llmModel

$udFile = Join-Path $env:TEMP 'safehaven-userdata.sh'
[System.IO.File]::WriteAllText($udFile, $ud, [System.Text.UTF8Encoding]::new($false))

# ── Launch instance ────────────────────────────────────────────────────────
Write-Host "Launching EC2 $InstanceType..."
$launchArgs = @(
    'ec2', 'run-instances'
    '--region', $Region, '--profile', $AwsProfile
    '--image-id', $ami
    '--instance-type', $InstanceType
    '--security-group-ids', $sgId
    '--user-data', "file://$udFile"
    '--count', '1'
    '--instance-initiated-shutdown-behavior', 'stop'
    '--tag-specifications',
        'ResourceType=instance,Tags=[{Key=Name,Value=safehaven},{Key=Project,Value=SafeHaven}]'
    '--query', 'Instances[0].InstanceId'
    '--output', 'text'
)
if ($KeyName) { $launchArgs += '--key-name', $KeyName }
$instanceId = (aws @launchArgs 2>&1).Trim()
if ($instanceId -notmatch '^i-') { throw "Launch failed: $instanceId" }
Write-Host "Launched: $instanceId"

# ── Wait for running + get IP ──────────────────────────────────────────────
Write-Host "Waiting for 'running' state..."
aws ec2 wait instance-running @P --instance-ids $instanceId 2>&1 | Out-Null
$publicIp = (aws ec2 describe-instances @P `
    --instance-ids $instanceId `
    --query "Reservations[0].Instances[0].PublicIpAddress" `
    --output text 2>&1).Trim()
Write-Host "Public IP: $publicIp"

# ── Save to config/aws.json ────────────────────────────────────────────────
$cfgPath = Join-Path $PSScriptRoot '..\config\aws.json'
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
if (-not ($cfg.PSObject.Properties.Name -contains 'deploy')) {
    $cfg | Add-Member -NotePropertyName deploy -NotePropertyValue ([PSCustomObject]@{})
}
$cfg.deploy | Add-Member -NotePropertyName ec2InstanceId -NotePropertyValue $instanceId  -Force
$cfg.deploy | Add-Member -NotePropertyName ec2PublicIp   -NotePropertyValue $publicIp    -Force
$cfg.deploy | Add-Member -NotePropertyName publicUrl     -NotePropertyValue "http://${publicIp}/report"       -Force
$cfg.deploy | Add-Member -NotePropertyName authorityUrl  -NotePropertyValue "http://${publicIp}:8080/console" -Force
$cfg | ConvertTo-Json -Depth 10 | Set-Content $cfgPath -Encoding UTF8
Write-Host "Saved URLs to config/aws.json"

# ── Print summary ──────────────────────────────────────────────────────────
Write-Host ""
Write-Host "======================================================"
Write-Host "EC2 instance: $instanceId"
Write-Host "Deployment is running in background (8-12 min)."
Write-Host ""
Write-Host "To watch progress (requires SSH key):"
Write-Host "  ssh -i <key.pem> ec2-user@$publicIp 'tail -f /var/log/safehaven-deploy.log'"
Write-Host ""
Write-Host "Once complete:"
Write-Host ""
Write-Host "  PUBLIC  (QR / parent):   http://$publicIp/report"
Write-Host "  AUTHORITY (console):     http://$publicIp`:8080/console"
Write-Host "  Health check:            http://$publicIp/api/health"
Write-Host "======================================================"

# Clean up temp file
Remove-Item $udFile -Force -ErrorAction SilentlyContinue
