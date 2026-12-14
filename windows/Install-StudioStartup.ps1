param(
  [ValidateSet('primary','secondary','third')][string]$Profile = 'primary',
  [string]$TaskName = '',
  [int]$Port = 8787,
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


. (Join-Path $PSScriptRoot 'Studio-Common.ps1')

$principalCheck = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principalCheck.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Refusing to register Studio startup task as Administrator. Run as the standard non-administrator user.'
  exit 1
}

$StudioDir = Get-StudioCanonicalPath (Split-Path -Parent $PSScriptRoot)
$Version = (Get-StudioReleaseVersion $StudioDir)
if ([string]::IsNullOrWhiteSpace($Version)) { $Version = '15.0.0' }

$StartScript = Join-Path $PSScriptRoot 'Start-Studio.ps1'
$ActionArgs = "-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File `"$StartScript`""
if ($legacy) { $ActionArgs += " -Port $Port" } else { $ActionArgs += " -Profile $Profile" }

if ($WhatIf) {
  Write-Output "WHATIF: Register-ScheduledTask -TaskName '$TaskName'"
  Write-Output "  UserId: $env:USERNAME (LogonType=Interactive, RunLevel=Limited)"
  Write-Output "  Trigger: AtLogOn (User=$env:USERNAME)"
  Write-Output "  Execute: powershell.exe $ActionArgs"
  Write-Output "  Settings: AllowStartIfOnBatteries, DontStopIfGoingOnBatteries, ExecutionTimeLimit=00:00:00, RestartCount=3, RestartInterval=00:01:00"
  exit 0
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $ActionArgs
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "RepX DevOps Studio V$Version local loopback monitor (least-privilege user task)" -Force | Out-Null
Write-Output "REGISTERED TaskName=$TaskName User=$env:USERNAME RunLevel=Limited"
exit 0
