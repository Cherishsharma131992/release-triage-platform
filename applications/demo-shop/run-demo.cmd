@echo off
rem One-click demo launcher: uses portable Node 22 so better-sqlite3 matches.
rem Chrome runs headed (visible) by default.
set "PATH=%USERPROFILE%\tools\node-v22.23.5-win-x64;%PATH%"
cd /d "%~dp0..\.."
call npm.cmd run demo:live
pause
