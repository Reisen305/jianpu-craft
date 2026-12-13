@echo off
rem ASCII only: cmd.exe is fragile with UTF-8/BOM in .cmd files.
rem One-click TIFA setup for the web audio referee (score-browser "audio-scan").
rem   setup-tifa.cmd          install / repair
rem   setup-tifa.cmd --check  print what is missing, exit 1 if not ready
rem Creates <AI>\models\audio\TIFA\venv, clones <AI>\vendor\TIFA at the pinned
rem commit, downloads TIFA-1.0 (about 150MB), and makes sure ffmpeg + UniDic exist.
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title SheetSage2 TIFA setup (audio referee)

set "HERE=%~dp0"
if exist "%HERE%score-browser\server.py" (
  for %%I in ("%HERE%..\..") do set "AI_ROOT=%%~fI"
  set "TOOLS_DIR=%HERE:~0,-1%"
) else (
  for %%I in ("%HERE%.") do set "AI_ROOT=%%~fI"
  set "TOOLS_DIR=%AI_ROOT%\tools\jianpu-craft"
)
if not exist "!TOOLS_DIR!\sheet2jp\tools\lrc-tifa-align.py" (
  echo   [X] cannot find sheet2jp\tools\lrc-tifa-align.py under !TOOLS_DIR!
  echo       put this file in the jianpu-craft repo root, next to install.cmd
  pause
  exit /b 1
)

set "TIFA_REPO=!AI_ROOT!\vendor\TIFA"
set "MODEL_DIR=!AI_ROOT!\models\audio\TIFA"
set "MODEL_PATH=!MODEL_DIR!\TIFA-1.0\model.pt"
set "VENV=!MODEL_DIR!\venv"
set "VPY=!VENV!\Scripts\python.exe"
set "TIFA_COMMIT=7b210ca"
set "MODEL_URL=https://github.com/openvpi/TIFA/releases/download/v1.0.0/TIFA-1.0.zip"

echo   AI root : !AI_ROOT!
echo   tools   : !TOOLS_DIR!
echo.

if /I "%~1"=="--check" goto :CHECK

rem ---------- [1/5] ffmpeg ----------
echo   ==== [1/5] ffmpeg ====
where ffmpeg >nul 2>&1
if not errorlevel 1 goto :FFMPEG_OK
where winget >nul 2>&1
if errorlevel 1 (
  echo   [X] ffmpeg missing and winget not found. Install ffmpeg, then re-run.
  pause
  exit /b 1
)
winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Links;!PATH!"
where ffmpeg >nul 2>&1
if errorlevel 1 (
  echo   [!] ffmpeg not visible in this window yet. Close it, open a new one, re-run.
  pause
  exit /b 1
)
:FFMPEG_OK
echo   ffmpeg OK

rem ---------- [2/5] venv ----------
echo   ==== [2/5] python venv ====
if exist "!VPY!" goto :VENV_OK
set "PYLAUNCH="
py -3.11 -c "import sys" >nul 2>&1
if not errorlevel 1 set "PYLAUNCH=py -3.11"
if not defined PYLAUNCH (
  py -3.12 -c "import sys" >nul 2>&1
  if not errorlevel 1 set "PYLAUNCH=py -3.12"
)
if not defined PYLAUNCH (
  python -c "import sys" >nul 2>&1
  if not errorlevel 1 set "PYLAUNCH=python"
)
if not defined PYLAUNCH (
  echo   [X] no usable Python 3 found. Run install.cmd first.
  pause
  exit /b 1
)
echo   creating !VENV! with !PYLAUNCH! ...
!PYLAUNCH! -m venv "!VENV!"
if errorlevel 1 (
  echo   [X] venv creation failed.
  pause
  exit /b 1
)
"!VPY!" -m pip install --upgrade pip
if errorlevel 1 (
  echo   [X] pip upgrade failed.
  pause
  exit /b 1
)
:VENV_OK
echo   venv OK

rem ---------- [3/5] TIFA repo ----------
echo   ==== [3/5] TIFA repo ====
if exist "!TIFA_REPO!\infer.py" goto :REPO_OK
if not exist "!AI_ROOT!\vendor" mkdir "!AI_ROOT!\vendor"
git clone https://github.com/openvpi/TIFA.git "!TIFA_REPO!"
if errorlevel 1 (
  echo   [X] git clone failed. Check network / Git login, then re-run.
  pause
  exit /b 1
)
pushd "!TIFA_REPO!"
git checkout !TIFA_COMMIT!
popd
:REPO_OK
echo   repo OK

rem ---------- [4/5] python deps ----------
echo   ==== [4/5] python deps (torch CPU + requirements + UniDic) ====
"!VPY!" -m pip install --index-url https://download.pytorch.org/whl/cpu torch
if errorlevel 1 (
  echo   [X] torch install failed.
  pause
  exit /b 1
)
"!VPY!" -m pip install -r "!TIFA_REPO!\requirements.txt"
if errorlevel 1 (
  echo   [X] TIFA requirements failed.
  pause
  exit /b 1
)
"!VPY!" -m pip install "g2pflow[ja]"
if errorlevel 1 (
  echo   [X] g2pflow[ja] install failed (Japanese lyrics need fugashi + unidic).
  pause
  exit /b 1
)
"!VPY!" -m unidic download
if errorlevel 1 (
  echo   [X] UniDic dictionary download failed.
  pause
  exit /b 1
)
echo   deps OK

rem ---------- [5/5] model ----------
echo   ==== [5/5] TIFA-1.0 model ====
if exist "!MODEL_PATH!" goto :MODEL_OK
if not exist "!MODEL_DIR!" mkdir "!MODEL_DIR!"
echo   downloading about 150MB ...
curl.exe -L --fail -o "!MODEL_DIR!\TIFA-1.0.zip" "!MODEL_URL!"
if errorlevel 1 (
  echo   curl failed, trying PowerShell ...
  powershell -NoProfile -Command "Invoke-WebRequest -Uri '!MODEL_URL!' -OutFile '!MODEL_DIR!\TIFA-1.0.zip'"
  if errorlevel 1 (
    echo   [X] model download failed. Check network, then re-run.
    pause
    exit /b 1
  )
)
powershell -NoProfile -Command "Expand-Archive -Force -LiteralPath '!MODEL_DIR!\TIFA-1.0.zip' -DestinationPath '!MODEL_DIR!'"
if errorlevel 1 (
  echo   [X] unzip failed.
  pause
  exit /b 1
)
del "!MODEL_DIR!\TIFA-1.0.zip"
:MODEL_OK
if not exist "!MODEL_PATH!" (
  echo   [X] !MODEL_PATH! still missing after unzip.
  pause
  exit /b 1
)
echo   model OK

echo.
echo   ==== smoke test ====
"!VPY!" -c "import textgrid, torch, g2pflow, unidic, os; assert os.path.isfile(os.path.join(unidic.DICDIR, 'sys.dic'))"
if errorlevel 1 (
  echo   [X] import check failed (textgrid / torch / g2pflow / unidic).
  pause
  exit /b 1
)
"!VPY!" "!TOOLS_DIR!\sheet2jp\tools\lrc-tifa-align.py" --help >nul
if errorlevel 1 (
  echo   [X] lrc-tifa-align.py --help failed.
  pause
  exit /b 1
)
echo.
echo   TIFA ready. The web page "audio referee" button now works.
echo   Restart score-browser once so it finds the new venv.
pause
exit /b 0

:CHECK
set "BAD=0"
where ffmpeg >nul 2>&1
if errorlevel 1 (
  echo   [ ] ffmpeg missing
  set "BAD=1"
) else (
  echo   [x] ffmpeg
)
if exist "!VPY!" (
  echo   [x] venv !VENV!
) else (
  echo   [ ] venv !VENV!
  set "BAD=1"
)
if exist "!TIFA_REPO!\infer.py" (
  echo   [x] TIFA repo
) else (
  echo   [ ] TIFA repo !TIFA_REPO!
  set "BAD=1"
)
if exist "!MODEL_PATH!" (
  echo   [x] model
) else (
  echo   [ ] model !MODEL_PATH!
  set "BAD=1"
)
if exist "!VPY!" (
  "!VPY!" -c "import textgrid, torch, g2pflow, unidic, os; assert os.path.isfile(os.path.join(unidic.DICDIR, 'sys.dic'))" >nul 2>&1
  if errorlevel 1 (
    echo   [ ] python deps / UniDic
    set "BAD=1"
  ) else (
    echo   [x] python deps / UniDic
  )
)
if "!BAD!"=="0" (
  echo   audio referee READY
  exit /b 0
)
echo   audio referee NOT ready - run setup-tifa.cmd (no arguments)
exit /b 1
