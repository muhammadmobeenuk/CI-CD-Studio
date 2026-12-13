param(
  [switch]$NoBackground,
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

& (Join-Path $PSScriptRoot 'Stop-Studio.ps1') -Port $Port -DataDir $DataDir
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& (Join-Path $PSScriptRoot 'Start-Studio.ps1') -NoBackground:$NoBackground -Port $Port -DataDir $DataDir
exit $LASTEXITCODE
