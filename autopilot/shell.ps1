$ErrorActionPreference = 'Stop'
$dest = $env:STUDIO_TARGET
$node = $env:STUDIO_NODE

$programsRoot = if ($env:STUDIO_MENU_DIR) { $env:STUDIO_MENU_DIR } else { [Environment]::GetFolderPath('Programs') }
if ([string]::IsNullOrWhiteSpace($programsRoot) -and $env:APPDATA) {
  $programsRoot = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
}
$menu = if ($env:STUDIO_MENU_FULL_DIR) { $env:STUDIO_MENU_FULL_DIR } elseif ($programsRoot) { Join-Path $programsRoot 'RepX Studio Cloud' } else { '' }

$desktopRoot = if ($env:STUDIO_DESKTOP_DIR) { $env:STUDIO_DESKTOP_DIR } else { [Environment]::GetFolderPath('DesktopDirectory') }
if ([string]::IsNullOrWhiteSpace($desktopRoot) -and $env:USERPROFILE) {
  $desktopRoot = Join-Path $env:USERPROFILE 'Desktop'
}
$desktop = if ($desktopRoot) { Join-Path $desktopRoot 'CI-CD-Studio.lnk' } else { '' }

$key = if ($env:STUDIO_UNINSTALL_KEY) { $env:STUDIO_UNINSTALL_KEY } else { 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\RepXStudioCloud' }
$runKey = if ($env:STUDIO_RUN_KEY) { $env:STUDIO_RUN_KEY } else { 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' }
$runName = 'RepXStudioCloud'
$skipRegistry = ($env:STUDIO_SKIP_REGISTRY -eq '1')

$items = [ordered]@{
  'RepX Studio Cloud' = ''
  'Connect' = 'setup'
  'Check now' = 'check'
  'Delivery settings' = 'push'
  'Disconnect' = 'disconnect'
  'Recovery' = 'reset'
  'Status' = 'status'
}

function Confirm-StudioAction([string]$text) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show($text, 'RepX Studio Cloud', 'YesNo', 'Question')
}

function Escape-PsSingle([string]$value) {
  return $value -replace "'", "''"
}

function Get-CanonicalDir([string]$path) {
  if ([string]::IsNullOrWhiteSpace($path)) { return '' }
  try { return [IO.Path]::GetFullPath($path).TrimEnd('\', '/') } catch { return $path.TrimEnd('\', '/') }
}

function Write-StudioShortcuts {
  if ([string]::IsNullOrWhiteSpace($menu) -or [string]::IsNullOrWhiteSpace($desktop)) {
    throw 'Could not resolve Windows Start Menu or Desktop folder.'
  }
  if ([string]::IsNullOrWhiteSpace($node) -or !(Test-Path -LiteralPath $node)) {
    throw 'Signed node.exe path is unavailable.'
  }
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $serverJs = Join-Path $dest 'local\server.mjs'
  $managed = Test-Path -LiteralPath (Join-Path $dest 'local\lifecycle.mjs')
  if ($managed) { $serverJs = Join-Path $dest 'local\lifecycle.mjs' }
  $cliJs = Join-Path $dest 'autopilot\cli.mjs'
  $nodePs = Escape-PsSingle $node
  $cliPs = Escape-PsSingle $cliJs

  if (!(Test-Path -LiteralPath $menu)) { New-Item -ItemType Directory -Path $menu -Force | Out-Null }
  if (!(Test-Path -LiteralPath $desktopRoot)) { New-Item -ItemType Directory -Path $desktopRoot -Force | Out-Null }

  $shell = New-Object -ComObject WScript.Shell
  foreach ($label in $items.Keys) {
    $linkPath = Join-Path $menu ($label + '.lnk')
    $link = $shell.CreateShortcut($linkPath)
    $link.WorkingDirectory = $dest
    if ($items[$label]) {
      $cmd = $items[$label]
      $link.TargetPath = $psExe
      $link.Arguments = "-NoProfile -NoExit -Command `"& '$nodePs' '$cliPs' $cmd`""
      $link.WindowStyle = 1
      $link.Description = "RepX Studio Cloud: $label"
    } else {
      $link.TargetPath = $node
      $link.Arguments = if ($managed) { "`"$serverJs`" start primary --open" } else { "`"$serverJs`" --open" }
      $link.WindowStyle = 7
      $link.IconLocation = "$node,0"
      $link.Description = 'CI-CD-Studio Local Dashboard & Orchestration'
    }
    $link.Save()
  }
  Copy-Item -LiteralPath (Join-Path $menu 'RepX Studio Cloud.lnk') -Destination $desktop -Force
  Copy-Item -LiteralPath (Join-Path $menu 'RepX Studio Cloud.lnk') -Destination (Join-Path $desktopRoot 'RepX Studio Cloud.lnk') -Force -ErrorAction SilentlyContinue
}

function Write-StudioRegistry {
  if ($skipRegistry) { return }
  if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
  Set-ItemProperty -Path $key -Name DisplayName -Value 'RepX Studio Cloud'
  Set-ItemProperty -Path $key -Name DisplayVersion -Value $env:STUDIO_VERSION
  Set-ItemProperty -Path $key -Name Publisher -Value 'RepX Studio'
  Set-ItemProperty -Path $key -Name InstallLocation -Value $dest
  Set-ItemProperty -Path $key -Name UninstallString -Value ('"' + $node + '" "' + (Join-Path $dest 'autopilot\install.mjs') + '" remove')
  Set-ItemProperty -Path $key -Name NoModify -Value 1 -Type DWord
  Set-ItemProperty -Path $key -Name NoRepair -Value 1 -Type DWord
}

function Set-StudioStartup([string]$mode) {
  if ($skipRegistry) { return }
  $runCmd = '"' + $node + '" "' + (Join-Path $dest 'local\server.mjs') + '"'
  if (Test-Path -LiteralPath (Join-Path $dest 'local\lifecycle.mjs')) { $runCmd = '"' + $node + '" "' + (Join-Path $dest 'local\lifecycle.mjs') + '" start primary' }
  $existing = Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
  $hasExisting = ($null -ne $existing -and $null -ne $existing.$runName)
  if ($mode -eq 'on') {
    if (!(Test-Path -LiteralPath $runKey)) { New-Item -Path $runKey -Force | Out-Null }
    Set-ItemProperty -Path $runKey -Name $runName -Value $runCmd
    Write-Output 'STARTUP=enabled'
  } elseif ($mode -eq 'off') {
    if ($hasExisting) { Remove-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue }
    Write-Output 'STARTUP=disabled'
  } elseif ($mode -eq 'preserve') {
    if ($hasExisting) {
      Set-ItemProperty -Path $runKey -Name $runName -Value $runCmd
      Write-Output 'STARTUP=enabled'
    } else {
      Write-Output 'STARTUP=disabled'
    }
  }
}

function Get-ListenPid([int]$targetPort) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $targetPort -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($conn) { return [int]$conn.OwningProcess }
  } catch {}
  try {
    $lines = netstat -ano -p TCP 2>$null
    foreach ($line in $lines) {
      if ($line -match "^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):$targetPort\s+\S+\s+LISTENING\s+(\d+)\s*$") {
        return [int]$matches[1]
      }
    }
  } catch {}
  return $null
}

function Get-ProcDetail([int]$pidVal) {
  if ($pidVal -le 0) { return $null }
  try {
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$pidVal" -ErrorAction Stop
    if ($cim) {
      return [pscustomobject]@{
        Pid = [int]$cim.ProcessId
        Name = [string]$cim.Name
        ExecutablePath = [string]$cim.ExecutablePath
        CommandLine = [string]$cim.CommandLine
        HasCommandLine = $true
      }
    }
  } catch {}
  try {
    $p = Get-Process -Id $pidVal -ErrorAction Stop
    return [pscustomobject]@{
      Pid = [int]$p.Id
      Name = [string]$p.ProcessName
      ExecutablePath = [string]$p.Path
      CommandLine = ''
      HasCommandLine = $false
    }
  } catch {}
  return $null
}

function Test-OwnedLocalServer($detail, [string]$targetCanonical, [int]$pidHint, [bool]$httpVerified) {
  if ($null -eq $detail) { return 'DEAD' }
  $exeBase = if ($detail.ExecutablePath) { [IO.Path]::GetFileName($detail.ExecutablePath) } else { $detail.Name }
  $isNode = ($exeBase -ieq 'node.exe') -or ($exeBase -ieq 'node')
  if (-not $isNode) { return 'NOT_STUDIO' }

  if ($detail.HasCommandLine) {
    $cmd = $detail.CommandLine
    $expectedWin = Join-Path $targetCanonical 'local\server.mjs'
    $expectedPosix = Join-Path $targetCanonical 'local/server.mjs'
    if ($cmd.IndexOf($expectedWin, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd.IndexOf($expectedPosix, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      return 'OWNED'
    }
    if ($cmd -notmatch 'local[/\\]server\.mjs') { return 'NOT_STUDIO' }
    if ($cmd -match '(?:"([^"\r\n]+?local[/\\]server\.mjs)"|(?:^|\s)([^\s"\r\n]*local[/\\]server\.mjs))') {
      $scriptArg = if ($matches[1]) { $matches[1] } else { $matches[2] }
      if ([IO.Path]::IsPathRooted($scriptArg)) {
        $scriptRoot = Get-CanonicalDir (Split-Path -Parent (Split-Path -Parent $scriptArg))
        if ($scriptRoot -ine $targetCanonical) { return 'OTHER_STUDIO' }
        return 'OWNED'
      } elseif ($httpVerified) {
        return 'OWNED'
      }
    }
    return 'UNVERIFIED'
  }

  if ($httpVerified -and ($pidHint -le 0 -or $detail.Pid -eq $pidHint)) {
    if ($env:STUDIO_APP_DIR) {
      $hintRoot = Get-CanonicalDir $env:STUDIO_APP_DIR
      if ($hintRoot -ine $targetCanonical) { return 'OTHER_STUDIO' }
    }
    return 'OWNED'
  }
  return 'UNVERIFIED'
}

switch ($env:STUDIO_ACTION) {
  'checkFresh' {
    if (($menu -and (Test-Path -LiteralPath $menu)) -or ($desktop -and (Test-Path -LiteralPath $desktop)) -or (-not $skipRegistry -and (Test-Path -LiteralPath $key))) {
      throw 'Studio shortcut or registration already exists.'
    }
    'OK'
  }
  'confirm' {
    if (($menu -and (Test-Path -LiteralPath $menu)) -or ($desktop -and (Test-Path -LiteralPath $desktop)) -or (-not $skipRegistry -and (Test-Path -LiteralPath $key))) {
      throw 'Studio shortcut or registration already exists.'
    }
    Confirm-StudioAction "Install CI-CD-Studio ($($env:STUDIO_VERSION)) for this Windows user?`n`n$dest`n`nAdds Desktop and Start menu shortcuts pointing to signed Node/PowerShell. Google and Antigravity remain disconnected until setup."
  }
  'confirmUpgrade' {
    $prevLabel = if ($env:STUDIO_PREV_VERSION) { $env:STUDIO_PREV_VERSION } else { 'existing install' }
    Confirm-StudioAction "Upgrade RepX Studio Cloud ($prevLabel -> $($env:STUDIO_VERSION))?`n`n$dest`n`nAny running local dashboard will be stopped cleanly, the previous installation will be backed up, and user configuration, credentials, budget, and reports will be preserved."
  }
  'confirmRollback' {
    Confirm-StudioAction "Restore RepX Studio Cloud ($($env:STUDIO_VERSION)) from verified backup?`n`n$dest`n`nUser configuration, credentials, budget, and reports will be preserved."
  }
  'confirmRemove' {
    Confirm-StudioAction 'Close Studio and finish active jobs first. Remove Studio and its hook? Local reports and backups will be kept.'
  }
  'install' {
    Write-StudioShortcuts
    Write-StudioRegistry
    $startupMode = if ($env:STUDIO_STARTUP) { $env:STUDIO_STARTUP } else { 'off' }
    Set-StudioStartup $startupMode
  }
  'upgrade' {
    Write-StudioShortcuts
    Write-StudioRegistry
    $startupMode = if ($env:STUDIO_STARTUP) { $env:STUDIO_STARTUP } else { 'preserve' }
    Set-StudioStartup $startupMode
  }
  'startup' {
    Set-StudioStartup 'on'
  }
  'no-startup' {
    Set-StudioStartup 'off'
  }
  'startupStatus' {
    if ($skipRegistry) { 'disabled'; break }
    $existing = Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
    if ($null -ne $existing -and $null -ne $existing.$runName) { 'enabled' } else { 'disabled' }
  }
  'stopServer' {
    $targetPort = if ($env:STUDIO_PORT -match '^\d+$') { [int]$env:STUDIO_PORT } else { 8795 }
    $pidHint = if ($env:STUDIO_PID -match '^\d+$') { [int]$env:STUDIO_PID } else { 0 }
    $httpVerified = ($env:STUDIO_HTTP_VERIFIED -eq '1')
    $targetCanonical = Get-CanonicalDir $dest

    $listenPid = Get-ListenPid $targetPort
    $candidatePid = if ($null -ne $listenPid) { $listenPid } else { $pidHint }
    if ($candidatePid -le 0) {
      Write-Output 'NOT_RUNNING'
      break
    }

    $detail = Get-ProcDetail $candidatePid
    $ownership = Test-OwnedLocalServer $detail $targetCanonical $pidHint $httpVerified
    if ($ownership -eq 'DEAD') {
      Write-Output 'NOT_RUNNING'
      break
    }
    if ($ownership -eq 'OTHER_STUDIO') {
      throw "Port $targetPort is running another Studio instance (PID=$($detail.Pid)). Close it before continuing."
    }
    if ($ownership -ne 'OWNED') {
      if ($null -eq $listenPid) {
        Write-Output 'NOT_RUNNING'
        break
      }
      throw "Port $targetPort is held by an unrelated or unverified process (PID=$($detail.Pid) $($detail.Name)). Close it before continuing."
    }

    $proc = Get-Process -Id $detail.Pid -ErrorAction SilentlyContinue
    if ($null -ne $proc) {
      if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
        $null = $proc.CloseMainWindow()
        $null = $proc.WaitForExit(1500)
      }
      if (-not $proc.HasExited) {
        Stop-Process -Id $detail.Pid -Force -ErrorAction SilentlyContinue
      }
    }
    for ($i = 0; $i -lt 25; $i++) {
      $stillProc = Get-Process -Id $detail.Pid -ErrorAction SilentlyContinue
      $stillListen = Get-ListenPid $targetPort
      if ($null -eq $stillProc -and $null -eq $stillListen) { break }
      Start-Sleep -Milliseconds 200
    }
    if ($null -ne (Get-ListenPid $targetPort)) {
      throw "Timed out waiting for Studio local server (PID=$($detail.Pid)) to release port $targetPort."
    }
    Write-Output "STOPPED PID=$($detail.Pid)"
  }
  'remove' {
    if ($menu) {
      foreach ($label in $items.Keys) {
        Remove-Item -LiteralPath (Join-Path $menu ($label + '.lnk')) -ErrorAction SilentlyContinue
      }
      if ((Test-Path -LiteralPath $menu) -and !(Get-ChildItem -LiteralPath $menu -Force)) {
        Remove-Item -LiteralPath $menu -ErrorAction SilentlyContinue
      }
    }
    if ($desktop) { Remove-Item -LiteralPath $desktop -ErrorAction SilentlyContinue }
    if ($desktopRoot) { Remove-Item -LiteralPath (Join-Path $desktopRoot 'RepX Studio Cloud.lnk') -ErrorAction SilentlyContinue }
    if (-not $skipRegistry) {
      Remove-Item -LiteralPath $key -ErrorAction SilentlyContinue
      $existing = Get-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
      if ($null -ne $existing -and $null -ne $existing.$runName) {
        Remove-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
      }
    }
  }
  'finish' {
    if ((Confirm-StudioAction 'Installation complete. Open the connection wizard now?') -eq 'Yes') {
      Start-Process -FilePath (Join-Path $menu 'Connect.lnk')
    }
  }
  default {
    throw "Unknown installer action: $($env:STUDIO_ACTION)"
  }
}
