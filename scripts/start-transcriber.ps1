<#
.SYNOPSIS
  Starts the local Whisper transcription service (transcriber/) on 127.0.0.1:8765.
.DESCRIPTION
  Creates transcriber/.venv and installs transcriber/requirements.txt on first use, downloads the model if it is
  not cached, then runs the service in this window (Ctrl+C stops it). The backend reaches it through
  config/detection.json transcription.local.url. Settings are TRANSCRIBER_* environment variables, see transcriber/README.md.
.EXAMPLE
  .\scripts\start-transcriber.ps1
  .\scripts\start-transcriber.ps1 -Model medium -Port 8765
  .\scripts\start-transcriber.ps1 -SkipInstall
#>
param(
  [string]$Model,
  [int]$Port,
  [string]$Languages,
  [switch]$LazyLoad,
  [switch]$SkipInstall
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path (Split-Path -Parent $PSScriptRoot) 'transcriber'
$py = Join-Path $dir '.venv\Scripts\python.exe'

if (-not (Test-Path $py)) {
  if ($SkipInstall) { throw "transcriber/.venv is missing and -SkipInstall was given." }
  Write-Host 'Creating transcriber/.venv ...'
  python -m venv (Join-Path $dir '.venv')
}
if (-not $SkipInstall) {
  & $py -m pip install --quiet --disable-pip-version-check -r (Join-Path $dir 'requirements.txt')
  if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }
}

if ($Model) { $env:TRANSCRIBER_MODEL = $Model }
if ($Port) { $env:TRANSCRIBER_PORT = "$Port" }
if ($Languages) { $env:TRANSCRIBER_LANGUAGES = $Languages }
if ($LazyLoad) { $env:TRANSCRIBER_LAZY_LOAD = 'true' }
$env:PYTHONIOENCODING = 'utf-8'

Push-Location $dir
try {
  Write-Host 'Checking the Whisper model cache (first run downloads it) ...'
  & $py -m safehaven_transcriber.download
  if ($LASTEXITCODE -ne 0) { throw 'model download failed' }
  Write-Host 'Starting the transcriber on 127.0.0.1 (Ctrl+C to stop) ...'
  & $py -m safehaven_transcriber
} finally {
  Pop-Location
}