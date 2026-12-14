# Optional Windows tray companion. Read-only notifications, no admin, no startup registration.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$mutex = New-Object System.Threading.Mutex($false, 'Local\RepXDevOpsStudioTrayV6')
if (-not $mutex.WaitOne(0)) { $mutex.Dispose(); exit 0 }
$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = [System.Drawing.SystemIcons]::Information
$icon.Text = 'RepX DevOps Studio | connecting'
$icon.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$script:RestartScript = Join-Path $PSScriptRoot 'Restart-Studio.ps1'
$script:StopScript = Join-Path $PSScriptRoot 'Stop-Studio.ps1'
$open = $menu.Items.Add('Open CI Studio'); $open.Add_Click({ Start-Process 'http://127.0.0.1:8787/' })
$restartItem = $menu.Items.Add('Restart Studio'); $restartItem.Add_Click({ Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',$script:RestartScript,'-Port','8787') -WindowStyle Hidden })
$stopItem = $menu.Items.Add('Stop Studio'); $stopItem.Add_Click({ Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',$script:StopScript,'-Port','8787') -WindowStyle Hidden })
$exitItem = $menu.Items.Add('Exit tray companion'); $exitItem.Add_Click({ [System.Windows.Forms.Application]::ExitThread() })
$icon.ContextMenuStrip = $menu
$icon.Add_DoubleClick({ Start-Process 'http://127.0.0.1:8787/' })
$script:cursor = $null
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 15000
$timer.Add_Tick({
    try {
        $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/notifications' -Headers @{'X-RepX-Monitor'='1'} -TimeoutSec 3 -MaximumRedirection 0
        if ($r.historyError) { $icon.Text = 'RepX DevOps Studio | ledger unavailable'; return }
        $latest = [long]$r.latestSeq
        if ($null -eq $script:cursor -or $latest -lt $script:cursor) { $script:cursor = $latest }
        $new = @($r.events | Where-Object { $_.seq -gt $script:cursor } | Sort-Object seq)
        $script:cursor = $latest
        if ($new.Count -gt 0) {
            $e = $new[-1]
            $outcome = if ($e.conclusion -eq 'success') {'Passed'} elseif ($e.conclusion -in @('failure','timed_out','startup_failure')) {'Failed'} else {'Completed'}
            $icon.BalloonTipTitle = "CI $outcome | $($new.Count) observed completion(s)"
            $icon.BalloonTipText = "Run #$([long]$e.id), attempt $([long]$e.attempt). Open Studio for details."
            $icon.BalloonTipIcon = if ($outcome -eq 'Failed') {[System.Windows.Forms.ToolTipIcon]::Warning} else {[System.Windows.Forms.ToolTipIcon]::Info}
            $icon.ShowBalloonTip(5000)
        }
        $icon.Text = if ($r.backgroundState -eq 'connected') {'RepX DevOps Studio | monitoring'} else {'RepX DevOps Studio | background not connected'}
    } catch { $icon.Text = 'RepX DevOps Studio | server unavailable' }
})
try { $timer.Start(); [System.Windows.Forms.Application]::Run() }
finally { $timer.Stop(); $timer.Dispose(); $icon.Visible=$false; $icon.Dispose(); $menu.Dispose(); $mutex.ReleaseMutex(); $mutex.Dispose() }
