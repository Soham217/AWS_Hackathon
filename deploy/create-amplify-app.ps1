<#
.SYNOPSIS  Creates the Amplify Hosting app (no Git needed), builds the frontend locally with non-secret VITE_* values
           and uploads it as a manual deployment. Idempotent: re-running redeploys the current build.
.NOTES     Run with an admin-capable profile. Needs deploy.apiUrl in config\aws.json (run create-fargate-service.ps1 first)
           or pass -ApiUrl. Writes deploy.amplifyAppId and deploy.amplifyUrl. Only non-secret values go into the build.
.EXAMPLE   powershell -File deploy\create-amplify-app.ps1
#>
param(
    [string]$Region = '',
    [string]$AppName = 'safehaven-frontend',
    [string]$BranchName = 'main',
    [string]$ApiUrl = '',
    [string]$Profile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
if ($Profile) { $env:AWS_PROFILE = $Profile }
$cfg = Get-SafeHavenConfig
if (-not $Region) { $Region = $cfg.region }
if (-not $ApiUrl) { if ($cfg.PSObject.Properties['deploy'] -and $cfg.deploy.apiUrl) { $ApiUrl = $cfg.deploy.apiUrl } else { throw 'No -ApiUrl and no deploy.apiUrl in config.' } }
if ($ApiUrl -notmatch '^https://') { throw "ApiUrl must be https:// (mixed content). Got: $ApiUrl" }
$ApiUrl = $ApiUrl.TrimEnd('/')
$caller = Invoke-Aws sts get-caller-identity
if ($caller.Account -ne $cfg.accountId) { throw "Signed in to account $($caller.Account) but config says $($cfg.accountId). Aborting." }

$envVars = @{
    VITE_API_BASE_URL = $ApiUrl
    VITE_COGNITO_USER_POOL_ID = $cfg.cognito.userPoolId
    VITE_COGNITO_CLIENT_ID = $cfg.cognito.clientId
}
$spaRule = @{ source = '</^[^.]+$|\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>'; target = '/index.html'; status = '200' }

$apps = Invoke-Aws amplify list-apps --region $Region
$app = $apps.apps | Where-Object { $_.name -eq $AppName } | Select-Object -First 1
if (-not $app) {
    $req = @{ name = $AppName; platform = 'WEB'; environmentVariables = $envVars; customRules = @($spaRule) }
    $f = New-JsonFile $req
    try { $app = (Invoke-Aws amplify create-app --cli-input-json "file://$f" --region $Region).app } finally { Remove-Item $f -Force }
    Write-Host "Created Amplify app $($app.appId)"
} else {
    $req = @{ appId = $app.appId; environmentVariables = $envVars; customRules = @($spaRule) }
    $f = New-JsonFile $req
    try { Invoke-Aws amplify update-app --cli-input-json "file://$f" --region $Region | Out-Null } finally { Remove-Item $f -Force }
    Write-Host "Amplify app exists: $($app.appId) (env vars refreshed)"
}
$appId = $app.appId
if (-not (Invoke-Aws -AllowFail amplify get-branch --app-id $appId --branch-name $BranchName --region $Region)) {
    Invoke-Aws amplify create-branch --app-id $appId --branch-name $BranchName --stage PRODUCTION --region $Region | Out-Null
    Write-Host "Created branch $BranchName"
}

# Build locally with the same VITE_* values Amplify would inject.
$frontend = Join-Path $script:Root 'frontend'
Push-Location $frontend
try {
    foreach ($k in $envVars.Keys) { Set-Item -Path "Env:$k" -Value $envVars[$k] }
    npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    npm run build; if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
} finally { Pop-Location }

$zip = Join-Path ([IO.Path]::GetTempPath()) 'safehaven-frontend.zip'
if (Test-Path $zip) { Remove-Item $zip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem   # forward-slash entry names (Compress-Archive in PS 5.1 writes backslashes)
[IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $frontend 'dist'), $zip, [IO.Compression.CompressionLevel]::Optimal, $false)

$dep = Invoke-Aws amplify create-deployment --app-id $appId --branch-name $BranchName --region $Region
Invoke-WebRequest -Uri $dep.zipUploadUrl -Method Put -InFile $zip -ContentType 'application/zip' -UseBasicParsing | Out-Null
Invoke-Aws amplify start-deployment --app-id $appId --branch-name $BranchName --job-id $dep.jobId --region $Region | Out-Null
Remove-Item $zip -Force

$status = ''
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 5
    $status = (Invoke-Aws amplify get-job --app-id $appId --branch-name $BranchName --job-id $dep.jobId --region $Region).job.summary.status
    if ($status -in 'SUCCEED', 'FAILED', 'CANCELLED') { break }
}
if ($status -ne 'SUCCEED') { throw "Amplify deployment ended with status '$status'" }

$url = "https://$BranchName.$($app.defaultDomain)"
Set-DeployConfigValue 'amplifyAppId' $appId
Set-DeployConfigValue 'amplifyUrl' $url
Write-Host "Frontend live: $url"
Write-Host "NEXT: allow this origin in the backend CORS list:  powershell -File deploy\create-fargate-service.ps1"
