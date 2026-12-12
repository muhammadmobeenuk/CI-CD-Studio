@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node.exe >nul 2>nul || (echo Install Node.js 24 or later first. & pause & exit /b 1)
node autopilot/install.mjs
if errorlevel 1 (pause & exit /b 1)
