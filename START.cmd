@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node >nul 2>nul || (echo Install Node.js 24 first. & pause & exit /b 1)
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" || (echo Use Node.js 24 or later. & pause & exit /b 1)
node local/lifecycle.mjs start primary --open
if errorlevel 1 (pause & exit /b 1)
