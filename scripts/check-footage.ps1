<#
.SYNOPSIS  Footage integration check (real Rekognition calls, a few cents at most).
.EXAMPLE   powershell -File scripts\check-footage.ps1 -Path C:\clips\fair.mp4
           powershell -File scripts\check-footage.ps1            # uses video.path from config\detection.json
.NOTES     Uses worker\.venv (see worker\README.md) and AWS_PROFILE (default: safehaven). Exit codes: 0 usable,
           1 file/footage problem, 2 AWS call blocked. See scripts\check_footage.py for what it measures.
#>
param([string]$Path = '', [int]$Frames = 12, [int]$MaxPeople = 6, [string]$Profile = 'soham')
$root = Split-Path $PSScriptRoot -Parent
$py = Join-Path $root 'worker\.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { Write-Host "FAIL  worker venv missing. Run the Setup section of worker\README.md first."; exit 1 }
if (-not $env:AWS_PROFILE) { $env:AWS_PROFILE = $Profile }
$argsList = @((Join-Path $PSScriptRoot 'check_footage.py'), '--frames', $Frames, '--max-people', $MaxPeople)
# Default to footage-1.mp4 when no path given and video.path in config is empty or wrong
if (-not $Path) { $Path = Join-Path $root 'footage\footage-1.mp4' }
if ($Path) { $argsList = @($argsList[0], $Path) + $argsList[1..($argsList.Count - 1)] }
& $py @argsList
exit $LASTEXITCODE
