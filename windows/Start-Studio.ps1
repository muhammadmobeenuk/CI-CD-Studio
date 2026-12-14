param(
  [ValidateSet('primary','secondary','third')][string]$Profile = 'primary',
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17'),
  [switch]$Supervised = $true,
  [int]$MaxRestarts = 5,
  [int]$RestartWindowSeconds = 300,
  [int]$MaxLogBytes = 2097152,
  [switch]$SupervisorWorker,
  [string]$InstanceId = '',
  [switch]$NoBackground,
  [switch]$Open
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Refusing to run Studio as Administrator. Use a standard non-administrator user account.'
  exit 1
}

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
  $args19 = @('start', $Profile)
  if ($Open) { $args19 += '--open' }
  & $node19 $manager19 @args19
  exit $LASTEXITCODE
}
if ($PSBoundParameters.ContainsKey('Profile')) { throw 'Profile cannot be combined with legacy monitor arguments.' }


$StudioDir = Get-StudioCanonicalPath (Split-Path -Parent $PSScriptRoot)
$ServerScript = Join-Path $StudioDir 'server.mjs'
if (-not (Test-Path -LiteralPath $ServerScript)) {
  Write-Error "Missing server entrypoint at $ServerScript"
  exit 1
}

$DataDir = Get-StudioCanonicalPath $DataDir
$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$StateFile = Join-Path $DataDir "studio-state-$Port.json"
$StopFlag = Join-Path $DataDir "studio-stop-$Port.flag"
$LogDir = Join-Path $DataDir 'logs'
$LogFile = Join-Path $LogDir "studio-$Port.log"
$ErrLogFile = Join-Path $LogDir "studio-$Port.err.log"

New-Item -ItemType Directory -Force -Path $DataDir, $LogDir | Out-Null

function Rotate-StudioLog([string]$Path, [int]$LimitBytes) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $len = (Get-Item -LiteralPath $Path).Length
  if ($len -lt $LimitBytes) { return }
  for ($i = 3; $i -ge 1; $i--) {
    $src = "$Path.$i"
    $dst = "$Path." + ($i + 1)
    if (Test-Path -LiteralPath $src) {
      if ($i -eq 3) { Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue }
      else { Move-Item -LiteralPath $src -Destination $dst -Force -ErrorAction SilentlyContinue }
    }
  }
  Move-Item -LiteralPath $Path -Destination "$Path.1" -Force -ErrorAction SilentlyContinue
}

if ($SupervisorWorker) {
  if ([string]::IsNullOrWhiteSpace($InstanceId)) {
    $InstanceId = [guid]::NewGuid().ToString()
  }
  $supInfo = Get-StudioProcessInfo $PID
  $restartTimes = New-Object System.Collections.Generic.List[datetime]
  $restartCount = 0

  while ($true) {
    if (Test-Path -LiteralPath $StopFlag) { break }
    Rotate-StudioLog $LogFile $MaxLogBytes
    Rotate-StudioLog $ErrLogFile $MaxLogBytes

    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
      $msg = "[$(Get-Date -Format 'o')] node.exe not found on PATH."
      Add-Content -Path $ErrLogFile -Value $msg
      Write-StudioJsonAtomic $StateFile ([ordered]@{
        state = 'dependency_missing'
        port = $Port
        studioDir = $StudioDir
        dataDir = $DataDir
        instanceId = $InstanceId
        updatedAt = (Get-Date).ToUniversalTime().ToString('o')
        lastError = 'node.exe not found on PATH'
      })
      exit 1
    }

    $nodeArgs = @(
      "`"$ServerScript`"",
      "--port=$Port",
      "--data-dir=`"$DataDir`"",
      "--instance-id=$InstanceId",
      "--studio-root=`"$StudioDir`""
    )

    if ($NoBackground) { $nodeArgs += '--no-background' }
    $proc = Start-Process -FilePath $nodeCmd.Source -ArgumentList $nodeArgs -WorkingDirectory $StudioDir -WindowStyle Hidden -RedirectStandardOutput $LogFile -RedirectStandardError $ErrLogFile -PassThru
    $childInfo = Get-StudioProcessInfo $proc.Id
    $nowIso = (Get-Date).ToUniversalTime().ToString('o')

    $meta = [ordered]@{
      pid = $proc.Id
      processCreationDate = if ($childInfo) { $childInfo.CreationDateUtc } else { $null }
      executablePath = if ($childInfo) { $childInfo.ExecutablePath } else { $nodeCmd.Source }
      supervisorPid = $PID
      supervisorCreationDate = if ($supInfo) { $supInfo.CreationDateUtc } else { $null }
      supervisorExecutablePath = if ($supInfo) { $supInfo.ExecutablePath } else { $null }
      instanceId = $InstanceId
      port = $Port
      dataDir = $DataDir
      studioDir = $StudioDir
      startedAt = $nowIso
      restartCount = $restartCount
      state = 'running'
    }
    Write-StudioJsonAtomic $RuntimeFile $meta
    Write-StudioJsonAtomic $StateFile ([ordered]@{
      state = 'running'
      pid = $proc.Id
      supervisorPid = $PID
      instanceId = $InstanceId
      port = $Port
      studioDir = $StudioDir
      dataDir = $DataDir
      startedAt = $nowIso
      updatedAt = $nowIso
      restartCount = $restartCount
      lastError = $null
    })

    $proc.WaitForExit()
    $exitCode = $proc.ExitCode
    $endedIso = (Get-Date).ToUniversalTime().ToString('o')

    if ((Test-Path -LiteralPath $StopFlag) -or -not $Supervised) {
      Write-StudioJsonAtomic $StateFile ([ordered]@{
        state = if (Test-Path -LiteralPath $StopFlag) { 'stopped_intentionally' } else { 'exited' }
        previousPid = $proc.Id
        instanceId = $InstanceId
        port = $Port
        studioDir = $StudioDir
        dataDir = $DataDir
        exitCode = $exitCode
        stoppedAt = $endedIso
        updatedAt = $endedIso
        restartCount = $restartCount
      })
      break
    }

    $now = Get-Date
    $cutoff = $now.AddSeconds(-$RestartWindowSeconds)
    for ($i = $restartTimes.Count - 1; $i -ge 0; $i--) {
      if ($restartTimes[$i] -lt $cutoff) { $restartTimes.RemoveAt($i) }
    }
    if ($restartTimes.Count -ge $MaxRestarts) {
      $errMsg = "Supervisor stopped: exceeded $MaxRestarts restarts in ${RestartWindowSeconds}s (last exitCode=$exitCode)."
      Add-Content -Path $ErrLogFile -Value "[$endedIso] $errMsg"
      Write-StudioJsonAtomic $StateFile ([ordered]@{
        state = 'max_restarts_exceeded'
        previousPid = $proc.Id
        instanceId = $InstanceId
        port = $Port
        studioDir = $StudioDir
        dataDir = $DataDir
        exitCode = $exitCode
        endedAt = $endedIso
        updatedAt = $endedIso
        restartCount = $restartCount
        lastError = $errMsg
      })
      Remove-Item -LiteralPath $RuntimeFile -Force -ErrorAction SilentlyContinue
      break
    }
    $restartCount++
    $restartTimes.Add($now)
    Write-StudioJsonAtomic $StateFile ([ordered]@{
      state = 'restarting'
      previousPid = $proc.Id
      instanceId = $InstanceId
      port = $Port
      studioDir = $StudioDir
      dataDir = $DataDir
      exitCode = $exitCode
      endedAt = $endedIso
      updatedAt = $endedIso
      restartCount = $restartCount
      lastError = "Process exited unexpectedly with code $exitCode; restarting in 5s"
    })
    Start-Sleep -Seconds 5
  }
  exit 0
}

# Verify node availability before spawning supervisor
$nodeCheck = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $nodeCheck) {
  Write-Error 'node.exe was not found on PATH.'
  exit 1
}

# Duplicate-instance & port-conflict guard using strict process + health identity
$listenPid = Get-StudioListeningPid $Port
if ($null -ne $listenPid) {
  $listenInfo = Get-StudioProcessInfo $listenPid
  if ((Test-IsOwnedStudioProcess -ProcInfo $listenInfo -StudioDir $StudioDir -Port $Port -Role 'server') -and (Test-StudioHealth -TargetPort $Port -StudioDir $StudioDir -ExpectedPid $listenPid)) {
    if ($Open) {
      Start-Process -FilePath 'rundll32.exe' -ArgumentList @('url.dll,FileProtocolHandler', "http://127.0.0.1:$Port") -WindowStyle Hidden
    }
    Write-Output "ALREADY_RUNNING PID=$listenPid URL=http://127.0.0.1:$Port"
    exit 0
  }
  $procName = if ($listenInfo) { $listenInfo.Name } else { 'unknown' }
  Write-Error "PORT_CONFLICT: 127.0.0.1:$Port is already in use by PID=$listenPid ($procName) not owned by $StudioDir. Refusing to terminate unrelated process."
  exit 2
}

if (Test-Path -LiteralPath $StopFlag) { Remove-Item -LiteralPath $StopFlag -Force -ErrorAction SilentlyContinue }

$newInstanceId = [guid]::NewGuid().ToString()
$powerShellPath = Join-Path $PSHOME 'powershell.exe'
# WMI starts a separate process without inheriting the caller's environment.
$policyArg = ''
if ($NoBackground -and (Get-ExecutionPolicy -Scope Process) -eq 'RemoteSigned' -and (Get-ExecutionPolicy) -eq 'RemoteSigned') {
  $configured = @(Get-ExecutionPolicy -List | Where-Object { $_.Scope -ne 'Process' -and $_.ExecutionPolicy -ne 'Undefined' })
  if ($configured.Count -eq 0) { $policyArg = ' -ExecutionPolicy RemoteSigned' }
}
$cmdLine = "`"$powerShellPath`"$policyArg -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File `"$PSCommandPath`" -Port $Port -DataDir `"$DataDir`" -MaxRestarts $MaxRestarts -RestartWindowSeconds $RestartWindowSeconds -MaxLogBytes $MaxLogBytes -InstanceId `"$newInstanceId`" -SupervisorWorker"
if ($NoBackground) { $cmdLine += ' -NoBackground' }
if ($Supervised) { $cmdLine += ' -Supervised' }

$cim = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine; CurrentDirectory = $StudioDir }
if ($cim.ReturnValue -ne 0) {
  Write-Error "Failed to spawn detached Studio supervisor (Win32_Process.Create ReturnValue=$($cim.ReturnValue))"
  exit 1
}
$supId = [int]$cim.ProcessId

$ready = $false
$supExited = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 250
  $meta = Read-StudioJsonSafe $RuntimeFile
  if ($null -ne $meta -and $meta.PSObject.Properties['instanceId'] -and $meta.instanceId -eq $newInstanceId -and $meta.PSObject.Properties['pid']) {
    $candidatePid = [int]$meta.pid
    if (Test-StudioHealth -TargetPort $Port -StudioDir $StudioDir -ExpectedPid $candidatePid -ExpectedInstanceId $newInstanceId) {
      $ready = $true
      break
    }
  }
  if (-not (Get-Process -Id $supId -ErrorAction SilentlyContinue)) {
    $supExited = $true
    break
  }
}

if (-not $ready) {
  Set-Content -LiteralPath $StopFlag -Value (Get-Date).ToUniversalTime().ToString('o') -Encoding ascii
  $meta = Read-StudioJsonSafe $RuntimeFile
  if ($null -ne $meta -and $meta.PSObject.Properties['instanceId'] -and $meta.instanceId -eq $newInstanceId) {
    if ($meta.PSObject.Properties['pid']) {
      $cInfo = Get-StudioProcessInfo ([int]$meta.pid)
      $cCreated = if ($meta.PSObject.Properties['processCreationDate']) { [string]$meta.processCreationDate } else { '' }
      if (Test-IsOwnedStudioProcess -ProcInfo $cInfo -StudioDir $StudioDir -Port $Port -Role 'server' -ExpectedInstanceId $newInstanceId -ExpectedCreationDate $cCreated) {
        Stop-Process -Id ([int]$meta.pid) -Force -ErrorAction SilentlyContinue
      }
    }
  }
  $sInfo = Get-StudioProcessInfo $supId
  if (Test-IsOwnedStudioProcess -ProcInfo $sInfo -StudioDir $StudioDir -Port $Port -Role 'supervisor' -ExpectedInstanceId $newInstanceId) {
    Stop-Process -Id $supId -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $RuntimeFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $StopFlag -Force -ErrorAction SilentlyContinue
  Write-StudioJsonAtomic $StateFile ([ordered]@{
    state = if ($supExited) { 'crashed' } else { 'startup_timeout' }
    instanceId = $newInstanceId
    port = $Port
    studioDir = $StudioDir
    dataDir = $DataDir
    endedAt = (Get-Date).ToUniversalTime().ToString('o')
    updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    lastError = if ($supExited) { 'Supervisor terminated prematurely before Studio became ready' } else { 'Studio failed to become ready within 15s' }
  })
  Write-Error "Studio failed to become ready on http://127.0.0.1:$Port. Check $ErrLogFile"
  exit 1
}

$nodePid = Get-StudioListeningPid $Port
if ($Open) {
  Start-Process -FilePath 'rundll32.exe' -ArgumentList @('url.dll,FileProtocolHandler', "http://127.0.0.1:$Port") -WindowStyle Hidden
}
Write-Output "STARTED PID=$nodePid SUPERVISOR_PID=$supId INSTANCE_ID=$newInstanceId URL=http://127.0.0.1:$Port"
exit 0
