@echo off
rem Always serve the folder this file lives in, whatever folder it was started from.
cd /d "%~dp0"
if not exist "%~dp0index.html" (
 echo index.html was not found next to START.cmd. Run START.cmd from the UCP-IDE-WEB folder.
 pause
 exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
 echo Node.js 20+ is required.
 pause
 exit /b 1
)
echo UCP-IDE starts in your browser. Keep this window open; close it to stop the server.
node server.mjs 8765 --open
pause
