@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js not found. & pause & exit /b 1)
echo Run this on the freshly extracted package or working checkout before enabling controls.
node tools/build-frontend.mjs --check
if errorlevel 1 goto failed
node tools/stage-release.mjs --verify-only
if errorlevel 1 goto failed
node --test --test-concurrency=1 tests/*.test.mjs
if errorlevel 1 goto failed
echo Offline checks passed. Live workstation and manual acceptance remain required.
pause
exit /b 0
:failed
echo Verification failed. Do not migrate or enable controls.
pause
exit /b 1
