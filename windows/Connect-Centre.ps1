[CmdletBinding(SupportsShouldProcess=$true)]
param([switch]$Logon)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$node=(Get-Command node.exe -CommandType Application).Source
$entry=Join-Path $root 'local\lifecycle.mjs'
if (!(Test-Path -LiteralPath $entry -PathType Leaf)) {throw 'Missing lifecycle launcher'}
& $node (Join-Path $root 'tools\verify-release.mjs')
if ($LASTEXITCODE -ne 0) {throw 'Release verification failed'}
$folders=@([Environment]::GetFolderPath('DesktopDirectory'),[Environment]::GetFolderPath('Programs'))
if ($Logon) {$folders += [Environment]::GetFolderPath('Startup')}
$backup=Join-Path $env:LOCALAPPDATA ('RepX-Studio-Automation\shortcut-backups\'+[Guid]::NewGuid())
$sh=New-Object -ComObject WScript.Shell
$i=0
foreach($folder in $folders){
 $i++
 if(!$folder -or !(Test-Path -LiteralPath $folder -PathType Container)){throw 'Missing shortcut directory'}
 $link=Join-Path $folder 'CI-CD-Studio.lnk'
 if($PSCmdlet.ShouldProcess($link,'Connect to verified Studio supervisor')){
  if(Test-Path -LiteralPath $link){
   New-Item -ItemType Directory -Path $backup -Force | Out-Null
   $copy=Join-Path $backup "$i.lnk.bak"
   Copy-Item -LiteralPath $link -Destination $copy
   if((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $link).Hash){throw 'Backup failed'}
   Write-Output "Original saved in $copy"
  }
  $shortcut=$sh.CreateShortcut($link)
  $shortcut.TargetPath=$node
  $shortcut.WorkingDirectory=$root
  $shortcut.Arguments='"'+$entry+'" start primary'
  if($i -lt 3){$shortcut.Arguments+=' --open'}
  $shortcut.IconLocation=$node+',0'
  $shortcut.WindowStyle=7
  $shortcut.Description='CI-CD-Studio Local Dashboard & Orchestration'
  $shortcut.Save()
  $actual=$sh.CreateShortcut($link)
  if($actual.Arguments -ne $shortcut.Arguments -or $actual.TargetPath -ne $node){throw 'Shortcut mismatch'}
  Write-Output $link
 }
}
