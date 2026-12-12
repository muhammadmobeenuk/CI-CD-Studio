@echo off
setlocal DisableDelayedExpansion
if "%~2"=="" (echo Supply the receipt path and then the report path. & exit /b 2)
set "receipt=%~f1"
set "report=%~f2"
cd /d "D:\WorkStation\RepX-AI" || exit /b 2
node "%~dp0colab\check.mjs" "%receipt%" "%report%"
exit /b %errorlevel%
