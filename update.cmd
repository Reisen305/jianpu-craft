@echo off
rem ASCII only: cmd.exe is fragile with UTF-8/BOM in .cmd files.
rem One-click update for an existing clone: git pull + npm install in sheet2jp.
chcp 65001 >nul
cd /d %~dp0

where git >nul 2>&1
if errorlevel 1 (
  echo Git not found. Run install.cmd first.
  pause
  exit /b 1
)

echo ==== git pull ====
git pull --ff-only
if errorlevel 1 (
  echo.
  echo git pull failed - the message above says why.
  echo If you have local edits in this folder, commit or discard them first.
  pause
  exit /b 1
)

echo.
echo ==== npm install (sheet2jp) ====
if exist "sheet2jp\package.json" (
  pushd sheet2jp
  call npm install --no-audit --no-fund
  popd
)

echo.
echo ==== TIFA env (web audio referee) ====
call "%~dp0setup-tifa.cmd" --check
if errorlevel 1 (
  echo.
  choice /c YN /n /m " Install TIFA now for the audio referee (about 2 GB)? [Y/N] "
  if not errorlevel 2 call "%~dp0setup-tifa.cmd"
)

echo.
echo Updated. Close the old score-browser window, then start it again:
echo   score-browser\start-score-browser.cmd
echo (The restart button in the page only works once the new server is running.)
pause
