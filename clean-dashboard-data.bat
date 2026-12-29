@echo off
rem Deletes the dashboard's saved data so the next run starts empty.
rem Double-click to run, or "clean-dashboard-data.bat /dryrun" to only list what would be deleted.
setlocal EnableExtensions
title Clean AI-Powered Automation Failure Triage ^& Release Decision Platform data
cd /d "%~dp0"

set "DRY=0"
if /i "%~1"=="/dryrun" set "DRY=1"
set "FAILED=0"
set "FOUND=0"

echo.
echo  Clean AI-Powered Automation Failure Triage ^& Release Decision Platform data
echo  ==========================================================================
echo  Deletes, for every way of starting the dashboard:
echo    - saved assessments (Assessment dropdown), failure history, waivers, screenshots
echo      (applications\demo-shop\.live, applications\demo-shop\.upload-test, applications\*\.dashboard-data,
echo       platform\server\data)
echo    - old Allure results that would otherwise be re-imported (applications\demo-shop\allure-reports)
echo    - uploaded Allure results
echo  Nothing in git is touched. Jira issues are not affected.
echo.

netstat -ano | findstr /r /c:":4000 .*LISTENING" >nul
if not errorlevel 1 (
  echo  A dashboard is still running on http://localhost:4000.
  echo  Stop it first: press Ctrl+C in the window where you started it, then run this again.
  goto :end
)

if "%DRY%"=="1" (
  echo  Dry run: listing what would be deleted.
  echo.
) else (
  choice /c YN /n /m " Delete all dashboard data now? [Y/N] "
  if errorlevel 2 (
    echo  Cancelled. Nothing was deleted.
    goto :end
  )
  echo.
)

rem Live demo (demo:go / no-go / hold / random, e2e:random, e2e:tests)
call :remove "applications\demo-shop\.live\triage.db"
call :remove "applications\demo-shop\.live\triage.db-wal"
call :remove "applications\demo-shop\.live\triage.db-shm"
call :remove "applications\demo-shop\.live\uploads"
call :remove "applications\demo-shop\.live\allure-results"
for %%F in ("applications\demo-shop\.live\rerun*.log") do call :remove "%%~F"

rem Allure results of earlier runs (the live dashboard re-assesses every run it finds here); README.md is kept
for /d %%D in ("applications\demo-shop\allure-reports\*") do call :remove "%%~D"

rem Upload-only dashboard (demo:upload)
call :remove "applications\demo-shop\.upload-test\triage.db"
call :remove "applications\demo-shop\.upload-test\triage.db-wal"
call :remove "applications\demo-shop\.upload-test\triage.db-shm"
call :remove "applications\demo-shop\.upload-test\uploads"

rem Dashboards started with scripts\run-dashboard.cmd <application>
for /d %%A in ("applications\*") do if exist "%%~A\.dashboard-data" call :remove "%%~A\.dashboard-data"

rem Plain dashboard (npm start / npm run dev)
call :remove "platform\server\data\triage.db"
call :remove "platform\server\data\triage.db-wal"
call :remove "platform\server\data\triage.db-shm"
call :remove "platform\server\data\uploads"

echo.
if "%FOUND%"=="0" (
  echo  Nothing to delete: the dashboard data is already clean.
) else if "%DRY%"=="1" (
  echo  Dry run finished. Nothing was deleted.
) else if "%FAILED%"=="1" (
  echo  Some items could not be deleted, usually because a dashboard or demo is still running.
  echo  Stop every dashboard / demo window ^(Ctrl+C^) and run this again.
) else (
  echo  Done. The next demo or dashboard run starts with an empty Assessment list and no failure history.
)
goto :end

:remove
if not exist "%~1" exit /b 0
set "FOUND=1"
if "%DRY%"=="1" (
  echo    would delete  %~1
  exit /b 0
)
if exist "%~1\*" (rmdir /s /q "%~1" 2>nul) else (del /f /q "%~1" 2>nul)
if exist "%~1" (
  echo    NOT DELETED   %~1  ^(in use^)
  set "FAILED=1"
) else (
  echo    deleted       %~1
)
exit /b 0

:end
echo.
pause
endlocal
