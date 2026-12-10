param(
  [int]$Port = 8787,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'RepX-CI-Studio-v5')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RuntimeFile = Join-Path $DataDir "studio-runtime-$Port.json"
$StopFlag = Join-Path $DataDir "studio-stop-$Port.flag"
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Set-Content -Path $StopFlag -Value (Get-Date).ToString('o') -Encoding ascii

function Stop-IfStudio([int]$TargetPid) {
  if ($TargetPid -le 0) { return }
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid" -ErrorAction SilentlyContinue
  if (-not $p -or -not $p.CommandLine) { return }
  if ($p.CommandLine -like '*Start-Studio.ps1*' -or $p.CommandLine -like '*server.mjs*' -or $p.CommandLine -like '*createMonitor*') {
    Stop-Process -Id $TargetPid -Force -ErrorAction SilentlyContinue
  }
}

if (Test-Path $RuntimeFile) {
  try {
    $meta = Get-Content $RuntimeFile -Raw | ConvertFrom-Json
    if ($meta.supervisorPid) { Stop-IfStudio ([int]$meta.supervisorPid) }
    if ($meta.pid) { Stop-IfStudio ([int]$meta.pid) }
  } catch {}
}

$conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($conn) { Stop-IfStudio ([int]$conn.OwningProcess) }

for ($i = 0; $i -lt 20; $i++) {
  $still = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if (-not $still) { break }
  Start-Sleep -Milliseconds 200
}

Remove-Item $RuntimeFile -Force -ErrorAction SilentlyContinue
Remove-Item $StopFlag -Force -ErrorAction SilentlyContinue
Write-Output "STOPPED PORT=$Port"
exit 0
