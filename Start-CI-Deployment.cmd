@echo off
cd /d "%~dp0"
echo LOCAL STATIC PREVIEW MODE: serves verified staged frontend files on 127.0.0.1:8791.
echo No backend, production service, cloud deployment or GitHub write access.
echo Never run as Administrator. Close Studio to stop the preview.
choice /C YN /M "Enable local preview deployment"
if errorlevel 2 exit /b 1
if not errorlevel 1 exit /b 1
node server.mjs --open --deployment
pause
