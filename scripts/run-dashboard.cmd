@echo off
rem Starts the dashboard for one application under test:  scripts\run-dashboard.cmd <application>
rem <application> is a folder under applications\ with an application.json (copy applications\_template to add one).
rem Earlier reports are kept; set FRESH=1 to start empty. HEADED=0 runs Playwright MCP headless.
setlocal
if "%~1"=="" (
  echo Usage: scripts\run-dashboard.cmd ^<application^>
  echo Applications:
  for /d %%D in ("%~dp0..\applications\*") do if exist "%%D\application.json" if /i not "%%~nxD"=="_template" echo   %%~nxD
  pause
  exit /b 1
)
if exist "%USERPROFILE%\tools\node-v22.23.5-win-x64\node.exe" set "PATH=%USERPROFILE%\tools\node-v22.23.5-win-x64;%PATH%"
cd /d "%~dp0.."
echo Building the dashboard...
call npm.cmd run build
if errorlevel 1 goto failed
node scripts\run-dashboard.mjs %1
pause
exit /b

:failed
echo.
echo Build failed; see the output above.
pause
exit /b 1
