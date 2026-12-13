param(
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17'),
  [switch]$SkipTelemetry,
  [switch]$Json
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'Studio-Common.ps1')

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isElevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$StudioDir = Get-StudioCanonicalPath (Split-Path -Parent $PSScriptRoot)
$DataDir = Get-StudioCanonicalPath $DataDir
$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$StateFile = Join-Path $DataDir "studio-state-$Port.json"
$LogFile = Join-Path $DataDir "logs\studio-$Port.log"

$meta = Read-StudioJsonSafe $RuntimeFile
$stateRecord = Read-StudioJsonSafe $StateFile

$listenPid = Get-StudioListeningPid $Port
$portConflict = $false
$running = $false
$ownedListener = $false
$verifiedSupervisorPid = $null
$sessionInfo = $null
$healthInfo = $null
$infraInfo = $null

if ($null -ne $meta -and $meta.PSObject.Properties['supervisorPid'] -and $meta.supervisorPid) {
  $supPid = [int]$meta.supervisorPid
  $supCreated = if ($meta.PSObject.Properties['supervisorCreationDate']) { [string]$meta.supervisorCreationDate } else { '' }
  $supInstance = if ($meta.PSObject.Properties['instanceId']) { [string]$meta.instanceId } else { '' }
  $supInfo = Get-StudioProcessInfo $supPid
  if (Test-IsOwnedStudioProcess -ProcInfo $supInfo -StudioDir $StudioDir -Port $Port -Role 'supervisor' -ExpectedInstanceId $supInstance -ExpectedCreationDate $supCreated) {
    $verifiedSupervisorPid = $supPid
  }
}

if ($null -ne $listenPid) {
  $listenInfo = Get-StudioProcessInfo $listenPid
  $ownedListener = Test-IsOwnedStudioProcess -ProcInfo $listenInfo -StudioDir $StudioDir -Port $Port -Role 'server'
  if ($ownedListener -and (Test-StudioHealth -TargetPort $Port -StudioDir $StudioDir -ExpectedPid $listenPid)) {
    try {
      $sessionInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/session" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 2
      $healthInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 2
      $running = $true
    } catch {
      $portConflict = $true
    }
    if ($running -and -not $SkipTelemetry) {
      try {
        $infraInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/infrastructure" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 9
      } catch {}
    }
  } else {
    $portConflict = $true
  }
}

$lifecycleState = 'not_started'
if ($running) {
  $lifecycleState = 'running'
} elseif ($portConflict) {
  $lifecycleState = 'port_conflict'
} elseif ($null -ne $stateRecord -and $stateRecord.PSObject.Properties['state']) {
  $lifecycleState = [string]$stateRecord.state
} elseif ($null -ne $meta) {
  $lifecycleState = 'crashed'
}

$task = Get-ScheduledTask -TaskName 'RepX-DevOps-Studio-V15' -ErrorAction SilentlyContinue
$taskState = if ($task) { "$($task.State)" } else { 'Not registered' }
$legacyTask = Get-ScheduledTask -TaskName 'RepX-DevOps-Studio-V14' -ErrorAction SilentlyContinue
$legacyTaskState = if ($legacyTask) { "$($legacyTask.State)" } else { 'Not registered' }
$logBytes = if (Test-Path -LiteralPath $LogFile) { (Get-Item -LiteralPath $LogFile).Length } else { 0 }

$guestState = $null
if ($infraInfo -and $infraInfo.PSObject.Properties['guestTelemetry'] -and $infraInfo.guestTelemetry -and $infraInfo.guestTelemetry.PSObject.Properties['state']) {
  $guestState = $infraInfo.guestTelemetry.state
}
$out = [ordered]@{
  running = $running
  lifecycleState = $lifecycleState
  pid = if ($running) { $listenPid } else { $null }
  listeningPid = $listenPid
  ownedByThisStudio = $ownedListener
  supervisorPid = $verifiedSupervisorPid
  instanceId = if ($healthInfo -and $healthInfo.PSObject.Properties['instanceId']) { $healthInfo.instanceId } elseif ($stateRecord -and $stateRecord.PSObject.Properties['instanceId']) { $stateRecord.instanceId } else { $null }
  port = $Port
  portConflict = $portConflict
  url = "http://127.0.0.1:$Port"
  studioDir = $StudioDir
  dataDir = $DataDir
  releaseVersion = if ($sessionInfo) { $sessionInfo.releaseVersion } else { $null }
  repository = if ($sessionInfo) { $sessionInfo.repository } else { $null }
  mode = if ($healthInfo) { $healthInfo.mode } else { $null }
  backgroundState = if ($healthInfo) { $healthInfo.backgroundState } else { $null }
  historyError = if ($healthInfo) { $healthInfo.historyError } else { $null }
  guestTelemetryState = $guestState
  stoppedAt = if (-not $running -and $stateRecord -and $stateRecord.PSObject.Properties['stoppedAt']) { $stateRecord.stoppedAt } else { $null }
  lastError = if (-not $running -and $stateRecord -and $stateRecord.PSObject.Properties['lastError']) { $stateRecord.lastError } else { $null }
  scheduledTaskState = $taskState
  legacyScheduledTaskState = $legacyTaskState
  logBytes = $logBytes
  isElevated = $isElevated
}

if ($Json) {
  $out | ConvertTo-Json -Compress
} else {
  $out.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }
}
exit 0
