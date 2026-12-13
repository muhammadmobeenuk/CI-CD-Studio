@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node >nul 2>nul || (echo Install Node 24 first. & pause & exit /b 1)
node acceptance/workstation.mjs
set "result=%errorlevel%"
echo Share only summary.json if you need help. Keep raw logs private.
if not "%result%"=="0" echo Check the report before migrating.
pause
exit /b %result%
