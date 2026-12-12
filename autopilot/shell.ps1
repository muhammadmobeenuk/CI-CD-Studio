$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$dest = $env:STUDIO_TARGET
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'RepX Studio Cloud'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\RepXStudioCloud'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'RepX Studio Cloud.lnk'
$items = [ordered]@{'RepX Studio Cloud'='';'Connect'='setup';'Check now'='check';'Delivery settings'='push';'Disconnect'='disconnect';'Recovery'='reset';'Status'='status'}
function Confirm-StudioAction([string]$text){
 [System.Windows.Forms.MessageBox]::Show($text,'RepX Studio Cloud','YesNo','Question')
}
switch ($env:STUDIO_ACTION) {
 'confirm' {
  if ((Test-Path $menu) -or (Test-Path $desktop) -or (Test-Path $key)) { throw 'Studio shortcut or registration already exists.' }
  Confirm-StudioAction "Install RepX Studio Cloud for this Windows user?`n`n$dest`n`nAdds Desktop and Start menu shortcuts. Google and Antigravity remain disconnected until setup."
 }
 'confirmRemove' { Confirm-StudioAction 'Close Studio and finish active jobs first. Remove Studio and its hook? Local reports will be kept.' }
 'install' {
  New-Item -ItemType Directory -Path $menu | Out-Null
  $shell = New-Object -ComObject WScript.Shell
  foreach($label in $items.Keys){
   $link = $shell.CreateShortcut((Join-Path $menu ($label+'.lnk')))
   $link.WorkingDirectory = $dest
   if($items[$label]){
    $link.TargetPath = Join-Path $dest 'Studio.cmd'
    $link.Arguments = $items[$label]
   }else{
    $link.TargetPath = Join-Path $dest 'START.cmd'
    $link.WindowStyle = 7
   }
   $link.Save()
  }
  Copy-Item -LiteralPath (Join-Path $menu 'RepX Studio Cloud.lnk') -Destination $desktop
  New-Item -Path $key | Out-Null
  Set-ItemProperty -Path $key -Name DisplayName -Value 'RepX Studio Cloud'
  Set-ItemProperty -Path $key -Name DisplayVersion -Value $env:STUDIO_VERSION
  Set-ItemProperty -Path $key -Name InstallLocation -Value $dest
  Set-ItemProperty -Path $key -Name UninstallString -Value ('"'+$env:STUDIO_NODE+'" "'+(Join-Path $dest 'autopilot\install.mjs')+'" remove')
 }
 'remove' {
  foreach($label in $items.Keys){Remove-Item -LiteralPath (Join-Path $menu ($label+'.lnk')) -ErrorAction SilentlyContinue}
  if((Test-Path $menu) -and !(Get-ChildItem -LiteralPath $menu -Force)){Remove-Item -LiteralPath $menu}
  Remove-Item -LiteralPath $desktop -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $key -ErrorAction SilentlyContinue
 }
 'finish' {
  if((Confirm-StudioAction 'Installation complete. Open the connection wizard now?') -eq 'Yes'){
   Start-Process -FilePath (Join-Path $menu 'Connect.lnk')
  }
 }
}
