param(
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17'),
  [switch]$Json
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isElevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$LogFile = Join-Path $DataDir "logs\studio-$Port.log"
$meta = $null
if (Test-Path $RuntimeFile) {
  try { $meta = Get-Content $RuntimeFile -Raw | ConvertFrom-Json } catch {}
}

$conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$listenPid = if ($conn) { [int]$conn.OwningProcess } else { $null }
$portConflict = $false
$running = $false
$sessionInfo = $null
$healthInfo = $null
$infraInfo = $null

if ($null -ne $listenPid) {
  try {
    $sessionInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/session" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 2
    $running = $true
    $healthInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 2
    $infraInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/infrastructure" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 4
  } catch {
    $portConflict = $true
  }
}

$task = Get-ScheduledTask -TaskName 'RepX-DevOps-Studio-V17' -ErrorAction SilentlyContinue
$taskState = if ($task) { "$($task.State)" } else { 'Not registered' }
$logBytes = if (Test-Path $LogFile) { (Get-Item $LogFile).Length } else { 0 }

$out = [ordered]@{
  running = $running
  pid = $listenPid
  supervisorPid = if ($meta) { $meta.supervisorPid } else { $null }
  port = $Port
  portConflict = $portConflict
  url = "http://127.0.0.1:$Port"
  releaseVersion = if ($sessionInfo) { $sessionInfo.releaseVersion } else { $null }
  repository = if ($sessionInfo) { $sessionInfo.repository } else { $null }
  mode = if ($healthInfo) { $healthInfo.mode } else { $null }
  backgroundState = if ($healthInfo) { $healthInfo.backgroundState } else { $null }
  historyError = if ($healthInfo) { $healthInfo.historyError } else { $null }
  guestTelemetryState = if ($infraInfo -and $infraInfo.guestTelemetry) { $infraInfo.guestTelemetry.state } else { $null }
  scheduledTaskState = $taskState
  logBytes = $logBytes
  isElevated = $isElevated
}

if ($Json) {
  $out | ConvertTo-Json -Compress
} else {
  $out.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }
}
exit 0
