@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node tools/studio-agent.mjs %*
exit /b %errorlevel%
