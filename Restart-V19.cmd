@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node local/lifecycle.mjs restart primary
exit /b %errorlevel%
