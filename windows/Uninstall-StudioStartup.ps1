param(
  [ValidateSet('primary','secondary','third')][string]$Profile = 'primary',
  [string]$TaskName = '',
  [int]$Port = 8787,
  [switch]$StopRunning,
  [switch]$WhatIf
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$legacy = $PSBoundParameters.ContainsKey('Port') -and $Port -notin @(8795,8796,8797)
if (-not $legacy -and $PSBoundParameters.ContainsKey('Port')) {
  $portProfile = @{8795='primary';8796='secondary';8797='third'}[$Port]
  if ($PSBoundParameters.ContainsKey('Profile') -and $Profile -ne $portProfile) { throw 'Profile and port conflict.' }
  $Profile = $portProfile
}
if ($legacy -and $PSBoundParameters.ContainsKey('Profile')) { throw 'Profile cannot be combined with legacy port.' }
if (-not $TaskName) { $TaskName = if ($legacy) { 'RepX-DevOps-Studio-V15' } else { 'RepX-Studio-V19-' + $Profile } }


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
  if ($legacy) { & (Join-Path $PSScriptRoot 'Stop-Studio.ps1') -Port $Port } else { & (Join-Path $PSScriptRoot 'Stop-Studio.ps1') -Profile $Profile }
  exit $LASTEXITCODE
}
exit 0
