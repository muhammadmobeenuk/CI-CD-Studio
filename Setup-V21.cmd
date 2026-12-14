@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node >nul 2>nul || (echo Node.js 24 or newer is required. & pause & exit /b 1)
node tools/setup.mjs
set "result=%errorlevel%"
pause
exit /b %result%
