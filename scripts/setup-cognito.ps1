# Idempotent: creates the Cognito user pool, SPA app client and one Central Coordinator user.
# Run with the DEFAULT (root) AWS profile:  powershell -File scripts\setup-cognito.ps1
# Writes poolId/clientId (non-secret) into config\aws.json under "cognito".
# The coordinator password is written ONLY to .secrets\coordinator-password.txt (gitignored). It is never printed.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$cfgPath = Join-Path $root 'config\aws.json'
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
$region = $cfg.region
$poolName = 'safehaven-coordinators'
$clientName = 'safehaven-console'
$username = 'coordinator'

function Invoke-AwsJson { $ErrorActionPreference = 'Continue'; $o = & aws @args --region $region --output json 2>&1 | Out-String; if ($LASTEXITCODE -ne 0) { throw "Invoke-AwsJson $($args[0..1] -join ' ') failed: $o" }; if ($o.Trim()) { $o | ConvertFrom-Json } }

$pool = (Invoke-AwsJson cognito-idp list-user-pools --max-results 60).UserPools | Where-Object { $_.Name -eq $poolName } | Select-Object -First 1
if (-not $pool) {
    $pool = (Invoke-AwsJson cognito-idp create-user-pool --pool-name $poolName `
        --policies 'PasswordPolicy={MinimumLength=12,RequireUppercase=true,RequireLowercase=true,RequireNumbers=true,RequireSymbols=false}' `
        --admin-create-user-config 'AllowAdminCreateUserOnly=true').UserPool
    Write-Host "Created user pool $($pool.Id)"
} else { Write-Host "User pool exists: $($pool.Id)" }
$poolId = $pool.Id

$client = (Invoke-AwsJson cognito-idp list-user-pool-clients --user-pool-id $poolId --max-results 60).UserPoolClients | Where-Object { $_.ClientName -eq $clientName } | Select-Object -First 1
if (-not $client) {
    $client = (Invoke-AwsJson cognito-idp create-user-pool-client --user-pool-id $poolId --client-name $clientName --no-generate-secret `
        --explicit-auth-flows ALLOW_USER_SRP_AUTH ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH `
        --prevent-user-existence-errors ENABLED).UserPoolClient
    Write-Host "Created app client $($client.ClientId)"
} else { Write-Host "App client exists: $($client.ClientId)" }
$clientId = $client.ClientId

$secretsDir = Join-Path $root '.secrets'
$pwFile = Join-Path $secretsDir 'coordinator-password.txt'
$userExists = $true
try { Invoke-AwsJson cognito-idp admin-get-user --user-pool-id $poolId --username $username | Out-Null } catch { $userExists = $false }
if (-not $userExists -or -not (Test-Path $pwFile)) {
    New-Item -ItemType Directory -Force $secretsDir | Out-Null
    $bytes = New-Object byte[] 18; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $pw = 'Sh-' + ([Convert]::ToBase64String($bytes) -replace '[+/=]', 'x') + '9aZ'
    if (-not $userExists) {
        Invoke-AwsJson cognito-idp admin-create-user --user-pool-id $poolId --username $username --message-action SUPPRESS | Out-Null
        Write-Host "Created user '$username'"
    }
    # Permanent so the SPA sign-in needs no new-password challenge.
    Invoke-AwsJson cognito-idp admin-set-user-password --user-pool-id $poolId --username $username --password $pw --permanent | Out-Null
    Set-Content -Path $pwFile -Value "username=$username`npassword=$pw" -Encoding ASCII
    Write-Host "Password written to .secrets\coordinator-password.txt"
} else { Write-Host "User '$username' exists; password file kept." }

$cfg | Add-Member -NotePropertyName cognito -NotePropertyValue ([pscustomobject]@{ userPoolId = $poolId; clientId = $clientId; region = $region }) -Force
[IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
Write-Host "config\aws.json updated with cognito.userPoolId / clientId"


