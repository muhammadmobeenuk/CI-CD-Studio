@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node tools/verify-release.mjs || exit /b 1
node tools/build-frontend.mjs --check || exit /b 1
node --test --test-concurrency=1 tests/*.test.mjs
exit /b %errorlevel%
