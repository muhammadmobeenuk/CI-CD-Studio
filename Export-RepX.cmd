@echo off
setlocal
cd /d "D:\WorkStation\RepX-AI" || (echo Checkout unavailable. See START-HERE.md for other locations. & pause & exit /b 1)
node "%~dp0colab\export.mjs"
if errorlevel 1 (pause & exit /b 1)
pause
