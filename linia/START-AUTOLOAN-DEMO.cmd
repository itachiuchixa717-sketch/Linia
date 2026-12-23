@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 LTS is required.
  pause
  exit /b 1
)
for /f "tokens=1 delims==" %%A in ('set LINIA_ 2^>nul') do set "%%A="
node -e "const n=require('node:net'); const s=n.createServer(); s.once('error',()=>process.exit(1)); s.listen(4180,'127.0.0.1',()=>s.close());"
if errorlevel 1 (
  echo Port 4180 is in use. No server was stopped.
  pause
  exit /b 1
)
echo Auto-loan simulation only. Do not enter real customer information.
node autoloan-demo-server.mjs --open
pause
