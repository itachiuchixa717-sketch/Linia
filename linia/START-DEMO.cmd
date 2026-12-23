@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 LTS is required. Install it from https://nodejs.org/en/download
  pause
  exit /b 1
)
for /f "tokens=1 delims==" %%A in ('set LINIA_ 2^>nul') do set "%%A="
set "LOCALAPPDATA=%~dp0demo-profile"
node -e "const n=require('node:net'); const s=n.createServer(); s.once('error',()=>process.exit(1)); s.listen(4178,'127.0.0.1',()=>s.close());"
if errorlevel 1 (
  echo Port 4178 is in use. Close the other preview first.
  pause
  exit /b 1
)
echo Linia preview: http://127.0.0.1:4178/
echo Synthetic examples only. Do not enter real customer information.
node server.mjs --open
pause
