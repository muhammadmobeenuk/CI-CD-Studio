@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node >nul 2>nul || (echo Install Node 24 first. & pause & exit /b 1)
node acceptance/windows-check.mjs targeted
set "result=%errorlevel%"
if not "%result%"=="0" echo Keep raw logs private. Share the BLOCKED or STUDIO_LIFECYCLE lines only.
pause
exit /b %result%
