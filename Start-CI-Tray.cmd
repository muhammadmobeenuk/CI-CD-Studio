@echo off
cd /d "%~dp0"
rem Start the normal monitor first. This companion never starts workflows or VMs.
powershell.exe -NoLogo -NoProfile -STA -File "%~dp0windows\CI-Tray.ps1"
if errorlevel 1 pause
