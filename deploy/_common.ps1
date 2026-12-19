# Shared helpers, dot-sourced by the deploy scripts. Not meant to be run directly.
$script:Root = Split-Path $PSScriptRoot -Parent
$script:ConfigPath = Join-Path $script:Root 'config\aws.json'

function Get-SafeHavenConfig {
    [IO.File]::ReadAllText($script:ConfigPath).TrimStart([char]0xFEFF) | ConvertFrom-Json
}

# Sets config\aws.json -> deploy.<Name> = Value (non-secret fields only). Re-reads the file right before writing.
function Set-DeployConfigValue([string]$Name, [string]$Value) {
    $cfg = Get-SafeHavenConfig
    if (-not $cfg.PSObject.Properties['deploy']) { $cfg | Add-Member -NotePropertyName deploy -NotePropertyValue ([pscustomobject]@{}) }
    if ($cfg.deploy.PSObject.Properties[$Name]) { $cfg.deploy.$Name = $Value } else { $cfg.deploy | Add-Member -NotePropertyName $Name -NotePropertyValue $Value }
    $json = $cfg | ConvertTo-Json -Depth 10
    [IO.File]::WriteAllText($script:ConfigPath, $json + "`n", (New-Object Text.UTF8Encoding($false)))
    Write-Host "config/aws.json: deploy.$Name = $Value"
}

# Runs the AWS CLI, returns parsed JSON (or $null for empty output). Throws on failure unless -AllowFail.
function Invoke-Aws {
    param([switch]$AllowFail, [Parameter(ValueFromRemainingArguments = $true)]$CliArgs)
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $out = & aws @CliArgs --output json 2>&1 | Out-String
    $code = $LASTEXITCODE; $ErrorActionPreference = $prev
    if ($code -ne 0) {
        if ($AllowFail) { return $null }
        throw "aws $($CliArgs[0..1] -join ' ') failed: $out"
    }
    if ($out.Trim()) { $out | ConvertFrom-Json }
}

# Writes an object as UTF-8 (no BOM) JSON to a temp file and returns its file:// URI for --cli-input-json.
function New-JsonFile($Object) {
    $p = Join-Path ([IO.Path]::GetTempPath()) ("safehaven-" + [guid]::NewGuid().ToString('N') + '.json')
    [IO.File]::WriteAllText($p, ($Object | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))
    return $p
}
