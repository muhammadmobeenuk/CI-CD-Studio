Set-StrictMode -Version Latest

function Get-StudioCanonicalPath([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
  try {
    return [IO.Path]::GetFullPath($Path).TrimEnd('\', '/')
  } catch {
    return $Path.TrimEnd('\', '/')
  }
}

function Get-StudioReleaseVersion([string]$StudioDir) {
  $infoPath = Join-Path $StudioDir 'release-info.mjs'
  if (-not (Test-Path -LiteralPath $infoPath)) { return $null }
  $raw = Get-Content -LiteralPath $infoPath -Raw -ErrorAction SilentlyContinue
  if ($raw -match "RELEASE_VERSION\s*=\s*'([^']+)'") {
    return $matches[1]
  }
  return $null
}

function Read-StudioJsonSafe([string]$Path) {
  try {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $raw = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    return ($raw | ConvertFrom-Json)
  } catch {
    return $null
  }
}

function Write-StudioJsonAtomic([string]$Path, $Object) {
  $parent = Split-Path -Parent $Path
  if ($parent -and -not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  $tmp = "$Path.tmp.$PID.$([guid]::NewGuid().ToString('N').Substring(0,8))"
  $json = $Object | ConvertTo-Json -Depth 6 -Compress
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText($tmp, $json, $utf8NoBom)
  Move-Item -LiteralPath $tmp -Destination $Path -Force
}

function Get-StudioListeningPid([int]$TargetPort) {
  $conn = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Get-StudioProcessInfo([int]$ProcessId) {
  if ($ProcessId -le 0) { return $null }
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction SilentlyContinue
  if (-not $p) { return $null }
  $createdUtc = $null
  if ($null -ne $p.CreationDate) {
    try {
      $createdUtc = ([DateTime]$p.CreationDate).ToUniversalTime().ToString('o')
    } catch {}
  }
  return [pscustomobject]@{
    ProcessId = [int]$p.ProcessId
    Name = [string]$p.Name
    ExecutablePath = [string]$p.ExecutablePath
    CommandLine = [string]$p.CommandLine
    CreationDateUtc = $createdUtc
  }
}

function Test-IsOwnedStudioProcess {
  param(
    $ProcInfo,
    [string]$StudioDir,
    [int]$Port,
    [ValidateSet('server', 'supervisor')][string]$Role = 'server',
    [string]$ExpectedInstanceId = '',
    [string]$ExpectedCreationDate = ''
  )
  if ($null -eq $ProcInfo) { return $false }
  if ([string]::IsNullOrWhiteSpace($ProcInfo.CommandLine) -or [string]::IsNullOrWhiteSpace($ProcInfo.ExecutablePath)) {
    return $false
  }
  if (-not [string]::IsNullOrWhiteSpace($ExpectedCreationDate) -and $ProcInfo.CreationDateUtc -ne $ExpectedCreationDate) {
    return $false
  }
  $canonicalStudio = Get-StudioCanonicalPath $StudioDir
  $exeName = [IO.Path]::GetFileName($ProcInfo.ExecutablePath)
  $cmd = $ProcInfo.CommandLine

  if ($Role -eq 'server') {
    if ($exeName -ine 'node.exe') { return $false }
    $serverScript = Join-Path $canonicalStudio 'server.mjs'
    if ($cmd.IndexOf($serverScript, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
    if ($cmd -notmatch "(?:^|\s)--port=$Port(?:\s|$)") { return $false }
    if (-not [string]::IsNullOrWhiteSpace($ExpectedInstanceId)) {
      if ($cmd -notmatch ("(?:^|\s)--instance-id=" + [regex]::Escape($ExpectedInstanceId) + "(?:\s|$)")) { return $false }
    }
    return $true
  }

  if ($exeName -ine 'powershell.exe') { return $false }
  $startScript = Join-Path $canonicalStudio 'windows\Start-Studio.ps1'
  if ($cmd.IndexOf($startScript, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
  if ($cmd -notmatch '(?:^|\s)-SupervisorWorker(?:\s|$)') { return $false }
  if ($cmd -notmatch "(?:^|\s)-Port\s+$Port(?:\s|$)") { return $false }
  if (-not [string]::IsNullOrWhiteSpace($ExpectedInstanceId)) {
    if ($cmd -notmatch ("(?:^|\s)-InstanceId\s+[`"']?" + [regex]::Escape($ExpectedInstanceId) + "[`"']?(?:\s|$)")) { return $false }
  }
  return $true
}

function Get-StudioHealthPayload([int]$TargetPort) {
  try {
    $res = Invoke-RestMethod -Uri "http://127.0.0.1:$TargetPort/api/health" -Headers @{ 'X-RepX-Monitor' = '1' } -TimeoutSec 2
    return $res
  } catch {
    return $null
  }
}

function Test-StudioHealth {
  param(
    [int]$TargetPort,
    [string]$StudioDir,
    [int]$ExpectedPid = 0,
    [string]$ExpectedInstanceId = ''
  )
  $h = Get-StudioHealthPayload $TargetPort
  if ($null -eq $h) { return $false }
  if (-not $h.PSObject.Properties['releaseVersion'] -or [string]::IsNullOrWhiteSpace([string]$h.releaseVersion)) { return $false }
  if (-not $h.PSObject.Properties['version'] -or [int]$h.version -ne 12) { return $false }
  if ($ExpectedPid -gt 0) {
    if (-not $h.PSObject.Properties['pid'] -or [int]$h.pid -ne $ExpectedPid) { return $false }
  }
  if ($h.PSObject.Properties['studioDir'] -and -not [string]::IsNullOrWhiteSpace([string]$h.studioDir)) {
    $actualDir = Get-StudioCanonicalPath ([string]$h.studioDir)
    $expectedDir = Get-StudioCanonicalPath $StudioDir
    if ($actualDir -ine $expectedDir) { return $false }
  }
  if (-not [string]::IsNullOrWhiteSpace($ExpectedInstanceId) -and $h.PSObject.Properties['instanceId']) {
    if ([string]$h.instanceId -ne $ExpectedInstanceId) { return $false }
  }
  return $true
}
