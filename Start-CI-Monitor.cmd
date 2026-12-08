@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed or not on PATH. & pause & exit /b 1)
where gh >nul 2>nul || (echo GitHub CLI is not installed or not on PATH. & pause & exit /b 1)
gh auth status --hostname github.com
if errorlevel 1 (echo Authenticate GitHub CLI first. & pause & exit /b 1)
rem Browser opens after local server is listening.
node server.mjs --open
pause
