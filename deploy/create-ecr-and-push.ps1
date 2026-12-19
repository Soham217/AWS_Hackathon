<#
.SYNOPSIS  Creates the ECR repository (once) and builds + pushes the backend image. Idempotent.
.NOTES     Needs Docker running. Run with an admin-capable profile (ecr:*). Writes deploy.imageUri to config\aws.json.
.EXAMPLE   powershell -File deploy\create-ecr-and-push.ps1
#>
param(
    [string]$Region = '',
    [string]$RepoName = 'safehaven-backend',
    [string]$Tag = (Get-Date -Format 'yyyyMMdd-HHmmss'),
    [string]$Profile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
if ($Profile) { $env:AWS_PROFILE = $Profile }
$cfg = Get-SafeHavenConfig
if (-not $Region) { $Region = $cfg.region }
$account = $cfg.accountId

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker is not installed or not on PATH.' }
$caller = Invoke-Aws sts get-caller-identity
if ($caller.Account -ne $account) { throw "Signed in to account $($caller.Account) but config says $account. Aborting." }

$repo = Invoke-Aws -AllowFail ecr describe-repositories --repository-names $RepoName --region $Region
if (-not $repo) {
    Invoke-Aws ecr create-repository --repository-name $RepoName --region $Region --image-scanning-configuration scanOnPush=true --encryption-configuration encryptionType=AES256 | Out-Null
    Write-Host "Created ECR repository $RepoName"
    $policy = @{ rules = @(@{ rulePriority = 1; description = 'Keep last 10 images'; selection = @{ tagStatus = 'any'; countType = 'imageCountMoreThan'; countNumber = 10 }; action = @{ type = 'expire' } }) }
    $pf = New-JsonFile $policy
    try { Invoke-Aws ecr put-lifecycle-policy --repository-name $RepoName --region $Region --lifecycle-policy-text "file://$pf" | Out-Null } finally { Remove-Item $pf -Force }
} else { Write-Host "ECR repository exists: $RepoName" }

$registry = "$account.dkr.ecr.$Region.amazonaws.com"
$image = "$registry/${RepoName}:$Tag"

# The password goes through stdin and is never printed.
aws ecr get-login-password --region $Region | docker login --username AWS --password-stdin $registry
if ($LASTEXITCODE -ne 0) { throw 'docker login failed' }

docker build --platform linux/amd64 -f (Join-Path $PSScriptRoot 'Dockerfile') -t $image $script:Root
if ($LASTEXITCODE -ne 0) { throw 'docker build failed' }
docker push $image
if ($LASTEXITCODE -ne 0) { throw 'docker push failed' }

Set-DeployConfigValue 'imageUri' $image
Write-Host "Pushed $image"
