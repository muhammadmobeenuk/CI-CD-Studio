param([ValidateSet('primary','secondary','third')][string]$Profile='primary')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$mutex=New-Object System.Threading.Mutex($false, ('Local\RepXStudioV19Tray-'+$Profile))
if (-not $mutex.WaitOne(0)) { $mutex.Dispose(); exit 0 }
$script:studioDir=Split-Path -Parent $PSScriptRoot
$script:manager=Join-Path $script:studioDir 'local\lifecycle.mjs'
$script:node=(Get-Command node.exe -ErrorAction Stop).Source
$script:profileName=$Profile
$script:port=@{primary=8795;secondary=8796;third=8797}[$Profile]
$icon=New-Object System.Windows.Forms.NotifyIcon
$icon.Icon=[System.Drawing.SystemIcons]::Information
$icon.Text='RepX Studio V21 preview | '+$Profile
$icon.Visible=$true
$menu=New-Object System.Windows.Forms.ContextMenuStrip
function Invoke-Manager([string]$Action) {
  # Show results in a separate minimized console. No cloud commands.
  Start-Process -FilePath $script:node -ArgumentList @('"'+$script:manager+'"',$Action,$script:profileName) -WorkingDirectory $script:studioDir -WindowStyle Minimized
}
$open=$menu.Items.Add('Open local dashboard');$open.Add_Click({Start-Process ('http://127.0.0.1:'+$script:port+'/')})
$centre=$menu.Items.Add('Command centre')
$centre.Add_Click({Start-Process ('http://127.0.0.1:'+$script:port+'/centre')})
$start=$menu.Items.Add('Start dashboard');$start.Add_Click({Invoke-Manager 'start'})
$restart=$menu.Items.Add('Restart dashboard');$restart.Add_Click({Invoke-Manager 'restart'})
$stop=$menu.Items.Add('Stop dashboard');$stop.Add_Click({Invoke-Manager 'stop'})
$exit=$menu.Items.Add('Exit tray only');$exit.Add_Click({[System.Windows.Forms.Application]::ExitThread()})
$icon.ContextMenuStrip=$menu
$icon.Add_DoubleClick({Start-Process ('http://127.0.0.1:'+$script:port+'/')})
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=15000
$script:lastStatus=$null
$timer.Add_Tick({try{$r=Invoke-RestMethod -Uri ('http://127.0.0.1:'+$script:port+'/api/package') -Headers @{'X-RepX-Monitor'='1'} -TimeoutSec 2 -MaximumRedirection 0;if($r.profile -eq $script:profileName){$icon.Text='RepX Studio V21 preview | responding'}else{$icon.Text='RepX Studio V21 preview | profile mismatch'}}catch{$icon.Text='RepX Studio V21 preview | unavailable'}
 if ($script:lastStatus -and $script:lastStatus -ne $icon.Text) {
  $icon.ShowBalloonTip(4000,'RepX Studio',$icon.Text,[System.Windows.Forms.ToolTipIcon]::Info)
 }
 $script:lastStatus=$icon.Text
})
try{$timer.Start();[System.Windows.Forms.Application]::Run()}finally{$timer.Stop();$timer.Dispose();$menu.Dispose();$icon.Visible=$false;$icon.Dispose();$mutex.ReleaseMutex();$mutex.Dispose()}
