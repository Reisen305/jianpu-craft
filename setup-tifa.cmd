@echo off
rem ASCII only: cmd.exe is fragile with UTF-8/BOM in .cmd files.
rem One-click TIFA setup for the web audio referee (score-browser "audio-scan").
rem   setup-tifa.cmd          install / repair
rem   setup-tifa.cmd --check  print what is missing, exit 1 if not ready
rem Layout (same as install/start scripts): legacy <AI>\vendor\TIFA + models\audio\TIFA
rem only when SHEET2JP_AI_ROOT is explicit or <AI>\tools\jianpu-craft is recognized;
rem otherwise TIFA repo/venv live under JIANPU_RUNTIME_HOME and the model under
rem JIANPU_MODELS_HOME (Windows defaults: %LOCALAPPDATA%\JianpuCraft\runtime|models).
rem Downloads TIFA-1.0 (about 150MB) at the pinned commit and checks ffmpeg + UniDic.
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title SheetSage2 TIFA setup (audio referee)

set "HERE=%~dp0"
for %%I in ("%HERE%.") do set "TOOLS_DIR=%%~fI"
set "REPO=1"
if not exist "!HERE!score-browser\server.py" set "REPO=0"
if "!REPO!"=="1" if exist "!HERE!score-browser\local-env.cmd" call "!HERE!score-browser\local-env.cmd"

rem Legacy aggregate root: explicit SHEET2JP_AI_ROOT, or recognized <AI>\tools\jianpu-craft.
set "AI_ROOT="
if defined SHEET2JP_AI_ROOT set "AI_ROOT=%SHEET2JP_AI_ROOT%"
if "!REPO!"=="1" if not defined AI_ROOT (
  for %%I in ("!HERE!.") do set "_T_NAME=%%~nxI"
  for %%I in ("!HERE!..") do set "_T_PARENT=%%~nxI"
  for %%I in ("!HERE!..\..") do set "_AI_CAND=%%~fI"
  if /i "!_T_NAME!"=="jianpu-craft" if /i "!_T_PARENT!"=="tools" (
    if exist "!_AI_CAND!\models\audio\sheetsage2-refined" set "AI_ROOT=!_AI_CAND!"
    if not defined AI_ROOT if exist "!_AI_CAND!\outputs\audio\sheetsage2" set "AI_ROOT=!_AI_CAND!"
    if not defined AI_ROOT if exist "!_AI_CAND!\vendor\TIFA" set "AI_ROOT=!_AI_CAND!"
  )
  set "_T_NAME="
  set "_T_PARENT="
  set "_AI_CAND="
)
if "!REPO!"=="0" (
  if not defined AI_ROOT for %%I in ("!HERE!.") do set "AI_ROOT=%%~fI"
  set "TOOLS_DIR=!AI_ROOT!\tools\jianpu-craft"
)
if not exist "!TOOLS_DIR!\sheet2jp\tools\lrc-tifa-align.py" (
  echo   [X] cannot find sheet2jp\tools\lrc-tifa-align.py under !TOOLS_DIR!
  echo       put this file in the jianpu-craft repo root, next to install.cmd
  pause
  exit /b 1
)

if defined AI_ROOT (
  set "DEF_REPO=!AI_ROOT!\vendor\TIFA"
  set "DEF_VENV=!AI_ROOT!\models\audio\TIFA\venv"
  set "DEF_MODEL_DIR=!AI_ROOT!\models\audio\TIFA"
) else (
  if not defined JIANPU_RUNTIME_HOME if defined LOCALAPPDATA set "JIANPU_RUNTIME_HOME=%LOCALAPPDATA%\JianpuCraft\runtime"
  if not defined JIANPU_RUNTIME_HOME set "JIANPU_RUNTIME_HOME=%USERPROFILE%\AppData\Local\JianpuCraft\runtime"
  if not defined JIANPU_MODELS_HOME if defined LOCALAPPDATA set "JIANPU_MODELS_HOME=%LOCALAPPDATA%\JianpuCraft\models"
  if not defined JIANPU_MODELS_HOME set "JIANPU_MODELS_HOME=%USERPROFILE%\AppData\Local\JianpuCraft\models"
  set "DEF_REPO=!JIANPU_RUNTIME_HOME!\TIFA"
  set "DEF_VENV=!JIANPU_RUNTIME_HOME!\TIFA-venv"
  set "DEF_MODEL_DIR=!JIANPU_MODELS_HOME!\TIFA"
)
if not defined TIFA_REPO set "TIFA_REPO=!DEF_REPO!"
if not defined TIFA_VENV set "TIFA_VENV=!DEF_VENV!"
if defined TIFA_MODEL (
  set "MODEL_PATH=!TIFA_MODEL!"
  for %%I in ("!TIFA_MODEL!\..\..") do set "MODEL_DIR=%%~fI"
) else (
  set "MODEL_DIR=!DEF_MODEL_DIR!"
  set "MODEL_PATH=!MODEL_DIR!\TIFA-1.0\model.pt"
)
set "VENV=!TIFA_VENV!"
set "VPY=!VENV!\Scripts\python.exe"
set "TIFA_COMMIT=7b210ca"
set "MODEL_URL=https://github.com/openvpi/TIFA/releases/download/v1.0.0/TIFA-1.0.zip"

if defined AI_ROOT (set "AI_ROOT_SHOW=!AI_ROOT! (legacy)") else (set "AI_ROOT_SHOW=(not detected; using runtime/models homes)")
echo   AI root : !AI_ROOT_SHOW!
echo   tools   : !TOOLS_DIR!
echo   repo    : !TIFA_REPO!
echo   venv    : !VENV!
echo   model   : !MODEL_PATH!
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
for %%I in ("!VENV!") do if not exist "%%~dpI" mkdir "%%~dpI"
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
for %%I in ("!TIFA_REPO!") do if not exist "%%~dpI" mkdir "%%~dpI"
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
  echo   [X] g2pflow[ja] install failed - Japanese lyrics need fugashi + unidic.
  pause
  exit /b 1
)
"!VPY!" -m unidic download
if errorlevel 1 (
  echo   [X] UniDic dictionary download failed.
  echo       If the download timed out, set HTTP_PROXY / HTTPS_PROXY and re-run.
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
  echo   [X] import check failed - textgrid / torch / g2pflow / unidic.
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
