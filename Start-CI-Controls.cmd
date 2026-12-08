@echo off
cd /d "%~dp0"
echo CONTROL MODE: cancellation can stop a real GitHub workflow; local import, staging and rollback are enabled. No deployment or retry is started automatically.
choice /C YN /M "Enable cancellation and local release controls"
if errorlevel 2 exit /b 1
if not errorlevel 1 exit /b 1
node server.mjs --open --controls
pause
