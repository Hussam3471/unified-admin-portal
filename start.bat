@echo off
chcp 65001 >nul
title Unified Admin Portal
cd /d "%~dp0"

if not defined PORT set "PORT=3000"

node -v >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 22.5+ is required. Download it from https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)

echo ====================================================================
echo   Unified Admin Portal
echo   URL: http://localhost:%PORT%
echo   Press Ctrl+C or close this window to stop the server.
echo ====================================================================
echo.

if not defined NO_BROWSER (
  start "" /b cmd /c "ping 127.0.0.1 -n 3 >nul & start http://localhost:%PORT%"
)
node --no-warnings server.js
pause
