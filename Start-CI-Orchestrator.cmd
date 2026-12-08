@echo off
cd /d "%~dp0"
echo LOCAL CONTROL MODE: imports and stages local archives, and can cancel real GitHub runs.
echo No deployments or automatic dispatches. Never run as Administrator.
choice /C YN /M "Enable local operations and cancellation"
if errorlevel 2 exit /b 1
if not errorlevel 1 exit /b 1
node server.mjs --open --controls
pause
