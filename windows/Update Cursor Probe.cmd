@echo off
setlocal
title Cursor Probe update
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "%~dp0Update-CursorProbe.ps1"
echo.
pause
