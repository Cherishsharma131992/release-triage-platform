@echo off
rem Upload-only dashboard: double-click to start a dashboard whose only option is
rem "Upload Allure results" (no demo data), plus the demo shop that Playwright MCP re-runs failures against.
rem Earlier reports are kept between launches; set FRESH=1 (or run clean-dashboard-data.bat) to start empty. HEADED=0 runs MCP headless.
rem Uses portable Node 22 when present so better-sqlite3 matches.
setlocal
if exist "%USERPROFILE%\tools\node-v22.23.5-win-x64\node.exe" set "PATH=%USERPROFILE%\tools\node-v22.23.5-win-x64;%PATH%"
cd /d "%~dp0..\.."
echo Building the dashboard...
call npm.cmd run build
if errorlevel 1 goto failed
node applications\demo-shop\run-upload-test.mjs
pause
exit /b

:failed
echo.
echo Build failed; see the output above.
pause
exit /b 1
