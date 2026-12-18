@echo off
rem Double-click to start Karaoke Party on Windows (needs Docker Desktop).
rem Runs scripts\start-windows.ps1; see docs\windows.md.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-windows.ps1" %*
echo.
pause
