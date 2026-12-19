<#
.SYNOPSIS  Real text call and real image call through the configured model provider (config/detection.json llm.provider).
.NOTES     Prints PASS or FAIL per step, never the API key. NVIDIA_API_KEY comes from the environment, or for local
           development from .secrets\nvidia.env. For provider "bedrock" run with AWS_PROFILE=safehaven.
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location (Join-Path $root 'backend')
try {
  npx tsx ../scripts/verify-llm.ts
  exit $LASTEXITCODE
} finally { Pop-Location }
