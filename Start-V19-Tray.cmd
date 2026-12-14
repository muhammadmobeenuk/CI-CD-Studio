@echo off
setlocal
cd /d "%~dp0" || exit /b 1
powershell.exe -NoProfile -File "%~dp0windows\V19-Tray.ps1"
exit /b %errorlevel%
