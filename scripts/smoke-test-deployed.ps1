<#
.SYNOPSIS  Smoke test of the deployed stack. Never prints the coordinator password or tokens.
.EXAMPLE   powershell -File scripts\smoke-test-deployed.ps1 -ApiUrl https://xxx.ecs.us-east-1.on.aws -FrontendUrl https://main.dxxxx.amplifyapp.com
           (URLs default to deploy.apiUrl / deploy.amplifyUrl in config\aws.json)
#>
param([string]$ApiUrl = '', [string]$FrontendUrl = '', [string]$Profile = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$cfg = [IO.File]::ReadAllText((Join-Path $root 'config\aws.json')).TrimStart([char]0xFEFF) | ConvertFrom-Json
if (-not $ApiUrl -and $cfg.PSObject.Properties['deploy']) { $ApiUrl = $cfg.deploy.apiUrl }
if (-not $FrontendUrl -and $cfg.PSObject.Properties['deploy']) { $FrontendUrl = $cfg.deploy.amplifyUrl }
if (-not $ApiUrl -or -not $FrontendUrl) { throw 'Pass -ApiUrl and -FrontendUrl (or run the deploy scripts first).' }
$ApiUrl = $ApiUrl.TrimEnd('/'); $FrontendUrl = $FrontendUrl.TrimEnd('/')
if ($Profile) { $env:AWS_PROFILE = $Profile }
$fail = 0
function Check([string]$Name, [scriptblock]$Test) {
    try { $detail = & $Test; Write-Host "PASS  $Name $detail" } catch { Write-Host "FAIL  $Name : $($_.Exception.Message)"; $script:fail++ }
}

foreach ($u in $ApiUrl, $FrontendUrl) { if ($u -notmatch '^https://') { Write-Host "FAIL  $u is not https://"; $fail++ } }

Check 'API /api/health over HTTPS' {
    $r = Invoke-RestMethod -Uri "$ApiUrl/api/health" -TimeoutSec 15
    if ($r.status -ne 'ok') { throw "unexpected body" }
}
Check 'Frontend serves HTML' {
    $r = Invoke-WebRequest -Uri $FrontendUrl -UseBasicParsing -TimeoutSec 15
    if ($r.StatusCode -ne 200 -or $r.Content -notmatch '<div id="root"') { throw "status $($r.StatusCode), no app root" }
}
Check 'Frontend deep link /console serves the app (SPA rewrite)' {
    $r = Invoke-WebRequest -Uri "$FrontendUrl/console" -UseBasicParsing -TimeoutSec 15
    if ($r.StatusCode -ne 200 -or $r.Content -notmatch '<div id="root"') { throw "status $($r.StatusCode)" }
}
Check 'CORS allows the frontend origin' {
    $r = Invoke-WebRequest -Uri "$ApiUrl/api/health" -UseBasicParsing -Headers @{ Origin = $FrontendUrl } -TimeoutSec 15
    if ($r.Headers['Access-Control-Allow-Origin'] -ne $FrontendUrl) { throw 'Access-Control-Allow-Origin missing; add the Amplify URL to CORS_ORIGINS (re-run create-fargate-service.ps1)' }
}
Check 'GET /api/cases without token is 401' {
    try { Invoke-WebRequest -Uri "$ApiUrl/api/cases" -UseBasicParsing -TimeoutSec 15 | Out-Null; throw 'expected 401' }
    catch { if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { return } ; throw }
}
Check 'Coordinator sign-in and GET /api/cases' {
    $pwFile = Join-Path $root '.secrets\coordinator-password.txt'
    if (-not (Test-Path $pwFile)) { throw '.secrets\coordinator-password.txt not found' }
    $pw = (Get-Content $pwFile -Raw).Trim()
    $body = @{ AuthFlow = 'USER_PASSWORD_AUTH'; ClientId = $cfg.cognito.clientId; AuthParameters = @{ USERNAME = 'coordinator'; PASSWORD = $pw } } | ConvertTo-Json -Depth 5
    $auth = Invoke-RestMethod -Method Post -Uri "https://cognito-idp.$($cfg.cognito.region).amazonaws.com/" -Body $body `
        -ContentType 'application/x-amz-json-1.1' -Headers @{ 'X-Amz-Target' = 'AWSCognitoIdentityProviderService.InitiateAuth' } -TimeoutSec 15
    $pw = $null; $body = $null
    $token = $auth.AuthenticationResult.AccessToken
    if (-not $token) { throw 'sign-in returned no access token (challenge or failure)' }
    $r = Invoke-RestMethod -Uri "$ApiUrl/api/cases" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 15
    $token = $null
    if ($null -eq $r.cases) { throw 'response has no cases array' }
    "($(@($r.cases).Count) open cases)"
}
if ($fail -gt 0) { Write-Host "$fail check(s) failed"; exit 1 }
Write-Host 'All checks passed'
