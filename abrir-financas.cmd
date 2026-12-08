@echo off
cd /d "%~dp0"
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3010 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
start "" http://127.0.0.1:3010/
node server.js
