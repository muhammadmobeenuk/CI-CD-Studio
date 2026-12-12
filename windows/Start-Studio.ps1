param(
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v17'),
  [switch]$Supervised = $true,
  [int]$MaxRestarts = 5,
  [int]$RestartWindowSeconds = 300,
  [int]$MaxLogBytes = 2097152,
  [switch]$SupervisorWorker
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Refusing to run Studio as Administrator. Use a standard non-administrator user account.'
  exit 1
}

$StudioDir = Split-Path -Parent $PSScriptRoot
$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$StopFlag = Join-Path $DataDir "studio-stop-$Port.flag"
$LogDir = Join-Path $DataDir 'logs'
$LogFile = Join-Path $LogDir "studio-$Port.log"
$ErrLogFile = Join-Path $LogDir "studio-$Port.err.log"

New-Item -ItemType Directory -Force -Path $DataDir, $LogDir | Out-Null

function Rotate-StudioLog([string]$Path, [int]$LimitBytes) {
  if (-not (Test-Path $Path)) { return }
  $len = (Get-Item $Path).Length
  if ($len -lt $LimitBytes) { return }
  for ($i = 3; $i -ge 1; $i--) {
    $src = "$Path.$i"
    $dst = "$Path." + ($i + 1)
    if (Test-Path $src) {
      if ($i -eq 3) { Remove-Item $src -Force -ErrorAction SilentlyContinue }
      else { Move-Item $src $dst -Force -ErrorAction SilentlyContinue }
    }
  }
  Move-Item $Path "$Path.1" -Force -ErrorAction SilentlyContinue
}

function Test-StudioHttp([int]$TargetPort) {
  try {
    $res = Invoke-WebRequest -Uri "http://127.0.0.1:$TargetPort/api/session" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 2 -UseBasicParsing
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Get-ListeningPid([int]$TargetPort) {
  $conn = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Test-IsStudioProcess([int]$ProcessId) {
  try {
    $record = Get-Content -LiteralPath $RuntimeFile -Raw | ConvertFrom-Json
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    return ($record.studioDir -eq $StudioDir -and $record.port -eq $Port -and $record.pid -eq $ProcessId -and $record.nodeStarted -eq $process.StartTime.ToUniversalTime().Ticks.ToString() -and $process.ProcessName -eq 'node')
  } catch { return $false }
}

if ($SupervisorWorker) {
  $restartTimes = New-Object System.Collections.Generic.List[datetime]
  while ($true) {
    if (Test-Path $StopFlag) { break }
    Rotate-StudioLog $LogFile $MaxLogBytes
    Rotate-StudioLog $ErrLogFile $MaxLogBytes

    $env:REPX_HISTORY_PATH = Join-Path $DataDir 'history.sqlite'
    $nodeArgs = if ($Port -eq 8787) {
      @('"server.mjs"', '--studio-supervised')
    } else {
      $env:REPX_HISTORY_PATH = Join-Path $DataDir 'history.sqlite'
      @('-e', "import('./server.mjs').then(({createMonitor,REPO})=>createMonitor({port:$Port,repository:REPO,historyPath:process.env.REPX_HISTORY_PATH,background:false}).listen($Port,'127.0.0.1'))")
    }

    $proc = Start-Process -FilePath 'node.exe' -ArgumentList $nodeArgs -WorkingDirectory $StudioDir -WindowStyle Hidden -RedirectStandardOutput $LogFile -RedirectStandardError $ErrLogFile -PassThru
    $meta = @{
      pid = $proc.Id
      nodeStarted = $proc.StartTime.ToUniversalTime().Ticks.ToString()
      supervisorStarted = (Get-Process -Id $PID).StartTime.ToUniversalTime().Ticks.ToString()
      supervisorPid = $PID
      port = $Port
      dataDir = $DataDir
      studioDir = $StudioDir
      startedAt = (Get-Date).ToString('o')
    } | ConvertTo-Json -Compress
    Set-Content -Path $RuntimeFile -Value $meta -Encoding utf8

    $proc.WaitForExit()
    if ((Test-Path $StopFlag) -or -not $Supervised) { break }

    $now = Get-Date
    $cutoff = $now.AddSeconds(-$RestartWindowSeconds)
    for ($i = $restartTimes.Count - 1; $i -ge 0; $i--) {
      if ($restartTimes[$i] -lt $cutoff) { $restartTimes.RemoveAt($i) }
    }
    if ($restartTimes.Count -ge $MaxRestarts) {
      Add-Content -Path $ErrLogFile -Value "[$($now.ToString('o'))] Supervisor stopped: exceeded $MaxRestarts restarts in ${RestartWindowSeconds}s."
      break
    }
    $restartTimes.Add($now)
    Start-Sleep -Seconds 5
  }
  exit 0
}

# Duplicate-instance & port-conflict guard
$listenPid = Get-ListeningPid $Port
if ($null -ne $listenPid) {
  if ((Test-IsStudioProcess $listenPid) -and (Test-StudioHttp $Port)) {
    Write-Output "ALREADY_RUNNING PID=$listenPid URL=http://127.0.0.1:$Port"
    exit 0
  }
  $procInfo = Get-Process -Id $listenPid -ErrorAction SilentlyContinue
  $procName = if ($procInfo) { $procInfo.ProcessName } else { 'unknown' }
  Write-Error "PORT_CONFLICT: 127.0.0.1:$Port is already in use by PID=$listenPid ($procName). Refusing to terminate unrelated process."
  exit 2
}

if (Test-Path $StopFlag) { Remove-Item $StopFlag -Force -ErrorAction SilentlyContinue }

$cmdLine = "powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File `"$PSCommandPath`" -Port $Port -DataDir `"$DataDir`" -MaxRestarts $MaxRestarts -RestartWindowSeconds $RestartWindowSeconds -MaxLogBytes $MaxLogBytes -SupervisorWorker"
if ($Supervised) { $cmdLine += ' -Supervised' }
$cim = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine; CurrentDirectory = $StudioDir }
if ($cim.ReturnValue -ne 0) {
  Write-Error "Failed to spawn detached Studio supervisor (Win32_Process.Create ReturnValue=$($cim.ReturnValue))"
  exit 1
}
$supId = [int]$cim.ProcessId

$ready = $false
for ($i = 0; $i -lt 48; $i++) {
  Start-Sleep -Milliseconds 250
  if ((Test-StudioHttp $Port) -and (Test-IsStudioProcess (Get-ListeningPid $Port))) { $ready = $true; break }
}

if (-not $ready) {
  Write-Error "Studio failed to become ready on http://127.0.0.1:$Port within 12s. Check $ErrLogFile"
  exit 1
}

$nodePid = Get-ListeningPid $Port
Write-Output "STARTED PID=$nodePid SUPERVISOR_PID=$supId URL=http://127.0.0.1:$Port"
exit 0
