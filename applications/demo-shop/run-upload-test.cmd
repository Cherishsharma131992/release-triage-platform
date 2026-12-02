@echo off
rem One-click test of "Upload Allure results": runs a release-decision suite, zips its Allure results,
rem uploads the zip to the dashboard and shows the assessment step by step (Playwright MCP re-runs included).
rem Usage: double-click and pick a suite, or: run-upload-test.cmd go ^| no-go ^| hold
rem Uses portable Node 22 when present so better-sqlite3 matches. Set HEADED=0 for a headless run.
setlocal
if exist "%USERPROFILE%\tools\node-v22.23.5-win-x64\node.exe" set "PATH=%USERPROFILE%\tools\node-v22.23.5-win-x64;%PATH%"

set "SUITE=%~1"
if not "%SUITE%"=="" goto run
echo Which suite should be uploaded?
echo   [G] go     - all tests pass                 -^> GO
echo   [N] no-go  - German VAT bug, MCP reproduces -^> NO-GO
echo   [H] hold   - known open Jira defect         -^> HOLD
choice /c GNH /n /m "Choose G, N or H: "
if errorlevel 3 (set "SUITE=hold") else if errorlevel 2 (set "SUITE=no-go") else (set "SUITE=go")

:run
cd /d "%~dp0..\.."
echo.
echo Building the dashboard...
call npm.cmd run build
if errorlevel 1 goto failed
node applications\demo-shop\run-upload-test.mjs --suite=%SUITE%
pause
exit /b

:failed
echo.
echo Build failed; see the output above.
pause
exit /b 1
