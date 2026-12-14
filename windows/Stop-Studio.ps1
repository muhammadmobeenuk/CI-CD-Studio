param(
  [ValidateSet('primary','secondary','third')][string]$Profile = 'primary',
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'Studio-Common.ps1')

# Default is the V19 local dashboard. Explicit legacy -Port/-DataDir calls retain V15 monitor behavior.
if (-not $PSBoundParameters.ContainsKey('DataDir') -and (-not $PSBoundParameters.ContainsKey('Port') -or $Port -in @(8795,8796,8797))) {
  if ($PSBoundParameters.ContainsKey('Port')) {
    $portProfile = @{8795='primary';8796='secondary';8797='third'}[$Port]
    if ($PSBoundParameters.ContainsKey('Profile') -and $Profile -ne $portProfile) { throw 'Profile and port conflict.' }
    $Profile = $portProfile
  }
  $node19 = (Get-Command node.exe -ErrorAction Stop).Source
  $manager19 = Join-Path (Split-Path -Parent $PSScriptRoot) 'local\lifecycle.mjs'
  $args19 = @('stop', $Profile)
  & $node19 $manager19 @args19
  exit $LASTEXITCODE
}
if ($PSBoundParameters.ContainsKey('Profile')) { throw 'Profile cannot be combined with legacy monitor arguments.' }


$StudioDir = Get-StudioCanonicalPath (Split-Path -Parent $PSScriptRoot)
$DataDir = Get-StudioCanonicalPath $DataDir
$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$StateFile = Join-Path $DataDir "studio-state-$Port.json"
$StopFlag = Join-Path $DataDir "studio-stop-$Port.flag"

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Set-Content -LiteralPath $StopFlag -Value (Get-Date).ToUniversalTime().ToString('o') -Encoding ascii

$meta = Read-StudioJsonSafe $RuntimeFile
$stoppedAny = $false
$previousPid = $null
$instanceId = if ($null -ne $meta -and $meta.PSObject.Properties['instanceId']) { [string]$meta.instanceId } else { '' }

if ($null -ne $meta) {
  if ($meta.PSObject.Properties['supervisorPid'] -and $meta.supervisorPid) {
    $supPid = [int]$meta.supervisorPid
    $supCreated = if ($meta.PSObject.Properties['supervisorCreationDate']) { [string]$meta.supervisorCreationDate } else { '' }
    $supInfo = Get-StudioProcessInfo $supPid
    if (Test-IsOwnedStudioProcess -ProcInfo $supInfo -StudioDir $StudioDir -Port $Port -Role 'supervisor' -ExpectedInstanceId $instanceId -ExpectedCreationDate $supCreated) {
      Stop-Process -Id $supPid -Force -ErrorAction SilentlyContinue
      $stoppedAny = $true
    }
  }
  if ($meta.PSObject.Properties['pid'] -and $meta.pid) {
    $srvPid = [int]$meta.pid
    $previousPid = $srvPid
    $srvCreated = if ($meta.PSObject.Properties['processCreationDate']) { [string]$meta.processCreationDate } else { '' }
    $srvInfo = Get-StudioProcessInfo $srvPid
    if (Test-IsOwnedStudioProcess -ProcInfo $srvInfo -StudioDir $StudioDir -Port $Port -Role 'server' -ExpectedInstanceId $instanceId -ExpectedCreationDate $srvCreated) {
      Stop-Process -Id $srvPid -Force -ErrorAction SilentlyContinue
      $stoppedAny = $true
    }
  }
}

$listenPid = Get-StudioListeningPid $Port
if ($null -ne $listenPid) {
  $listenInfo = Get-StudioProcessInfo $listenPid
  if (Test-IsOwnedStudioProcess -ProcInfo $listenInfo -StudioDir $StudioDir -Port $Port -Role 'server') {
    $previousPid = $listenPid
    Stop-Process -Id $listenPid -Force -ErrorAction SilentlyContinue
    $stoppedAny = $true
  } else {
    $procName = if ($listenInfo) { $listenInfo.Name } else { 'unknown' }
    Remove-Item -LiteralPath $StopFlag -Force -ErrorAction SilentlyContinue
    Write-Error "REFUSED_STOP: Port $Port is held by PID=$listenPid ($procName) which is not owned by Studio at $StudioDir."
    exit 2
  }
}

for ($i = 0; $i -lt 25; $i++) {
  if ($null -eq (Get-StudioListeningPid $Port)) { break }
  Start-Sleep -Milliseconds 200
}

$nowIso = (Get-Date).ToUniversalTime().ToString('o')
Write-StudioJsonAtomic $StateFile ([ordered]@{
  state = 'stopped_intentionally'
  previousPid = $previousPid
  instanceId = if ($instanceId) { $instanceId } else { $null }
  port = $Port
  studioDir = $StudioDir
  dataDir = $DataDir
  stoppedAt = $nowIso
  updatedAt = $nowIso
  stoppedProcess = $stoppedAny
})

Remove-Item -LiteralPath $RuntimeFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $StopFlag -Force -ErrorAction SilentlyContinue
Write-Output "STOPPED PORT=$Port"
exit 0
