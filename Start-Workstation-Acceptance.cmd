@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js not found. & pause & exit /b 1)
echo Start the normal read-only Studio monitor first. No workflow mutations are performed.
node acceptance/check.mjs
set "RESULT=%ERRORLEVEL%"
pause
exit /b %RESULT%
