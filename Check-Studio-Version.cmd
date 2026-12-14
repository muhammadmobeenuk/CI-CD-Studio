@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node tools/check-studio.mjs
set "result=%errorlevel%"
pause
exit /b %result%
