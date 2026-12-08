@echo off
cd /d "%~dp0"
echo REVIEWED RETRY MODE: only approved self-hosted expert push runs can be retried.
echo Review the exact commit and confirm VM isolation before requesting a retry.
echo No hosted fallback or production deployment. GitHub may reject a request.
choice /C YN /M "Enable reviewed retry and local controls"
if errorlevel 2 exit /b 1
if not errorlevel 1 exit /b 1
node server.mjs --open --controls --reviewed-reruns
pause
