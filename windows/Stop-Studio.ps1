param(
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$StopFlag = Join-Path $DataDir "studio-stop-$Port.flag"
$StudioDir = Split-Path -Parent $PSScriptRoot
function Listener {
  return (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1)
}
$listener = Listener
if (-not (Test-Path -LiteralPath $RuntimeFile)) {
  if ($listener) { throw 'No launch record. Leaving the listener untouched.' }
  Write-Output "STOPPED PORT=$Port"
  exit 0
}
$meta = Get-Content -LiteralPath $RuntimeFile -Raw | ConvertFrom-Json
if ($meta.port -ne $Port -or $meta.studioDir -ne $StudioDir -or $meta.dataDir -ne $DataDir) { throw 'Launch record does not belong to this installation.' }
if ($listener -and $listener.OwningProcess -ne $meta.pid) { throw 'Different listener detected. Stop refused.' }
function Get-OwnedProcess([int]$TargetPid,[string]$Started,[string]$ExpectedName,[string]$Marker) {
  $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
  if (-not $proc) { return $null }
  $info = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid" -ErrorAction Stop
  if ($proc.ProcessName -ne $ExpectedName -or $Started -ne $proc.StartTime.ToUniversalTime().Ticks.ToString() -or -not $info.CommandLine -or -not $info.CommandLine.Contains($Marker)) {
    throw 'Process identity changed. Stop refused.'
  }
  return $proc
}
$supervisor = Get-OwnedProcess $meta.supervisorPid $meta.supervisorStarted 'powershell' (Join-Path $PSScriptRoot 'Start-Studio.ps1')
$marker = if ($Port -eq 8787) { '--studio-supervised' } else { 'createMonitor' }
$node = Get-OwnedProcess $meta.pid $meta.nodeStarted 'node' $marker
Set-Content -LiteralPath $StopFlag -Value (Get-Date).ToString('o') -Encoding ascii
foreach ($owned in @($supervisor,$node)) {
  if ($owned -and -not $owned.HasExited) {
    $owned.Kill()
    if (-not $owned.WaitForExit(5000)) { throw 'Studio process did not exit.' }
  }
}
if (Listener) { throw 'Port still occupied. Review before restart.' }
Remove-Item -LiteralPath $RuntimeFile -Force
Remove-Item -LiteralPath $StopFlag -Force
Write-Output "STOPPED PORT=$Port"
exit 0
