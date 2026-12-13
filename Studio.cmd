@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node autopilot/cli.mjs %1
pause
