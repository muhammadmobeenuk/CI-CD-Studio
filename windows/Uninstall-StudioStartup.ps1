param(
  [string]$TaskName = 'RepX-DevOps-Studio-V14',
  [int]$Port = 8787,
  [switch]$StopRunning,
  [switch]$WhatIf
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($WhatIf) {
  Write-Output "WHATIF: Unregister-ScheduledTask -TaskName '$TaskName' -Confirm:`$false (StopRunning=$StopRunning; history.sqlite preserved)"
  exit 0
}

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "UNREGISTERED TaskName=$TaskName"
} else {
  Write-Output "NOT_REGISTERED TaskName=$TaskName"
}

if ($StopRunning) {
  & (Join-Path $PSScriptRoot 'Stop-Studio.ps1') -Port $Port
}
exit 0
