@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is required. & pause & exit /b 1)
where gh >nul 2>nul || (echo GitHub CLI is required. & pause & exit /b 1)
gh auth status --hostname github.com
if errorlevel 1 (echo Authenticate GitHub CLI first. & pause & exit /b 1)
node portfolio.mjs
pause
