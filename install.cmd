@echo off
rem cmd.exe 按字节偏移解析批处理，本文件必须存成 GBK(CP936) + CRLF。改编码：iconv -f UTF-8 -t GBK。
chcp 936 >nul 2>&1
setlocal EnableExtensions EnableDelayedExpansion
title 简谱工坊 安装 / 环境检查（Windows）

rem ===========================================================================
rem  用法：
rem    install.cmd                     仓库内检查（公共依赖 + 补齐网页依赖 + 只检测运行时）
rem    install.cmd --web-deps-only     只装网页依赖（sheet2jp 的 npm/jpfun）
rem    install.cmd --runtime [--cpu|--cuda]
rem                                    显式供给转写运行时（复用已有解释器优先，缺才建 venv）
rem    install.cmd --managed-ai-root   旧一键托管布局：clone/更新代码 + 网页依赖 + 托管运行时
rem    install.cmd --print-paths       只打印解析出的路径，不执行任何命令
rem
rem  --cpu / --cuda 只影响显式供给运行时，单独给出不会触发安装。
rem  PIANO2JP_PY / PIANO2JP_PM2S_REPO 也可用安装参数 --piano2jp-py / --piano2jp-pm2s 写入设置文件。
rem  不做：不自动下载模型、不升级已有 torch、不覆盖已有解释器、不自动迁移旧数据。
rem ===========================================================================

rem Capture script dir before arg parsing: cmd's SHIFT changes %0, so %~dp0
rem computed afterwards would point at the current working directory instead.
set "TOOLS=%~dp0"
set "ORIG_ARGS=%*"
set "MODE="
set "TORCH_MODE=ask"
set "PIANO_PY_OPT="
set "PIANO_PM2S_OPT="
:ARGS
if "%~1"=="" goto ARGSDONE
if /i "%~1"=="--web-deps-only"   set "MODE=web"
if /i "%~1"=="--runtime"         set "MODE=runtime"
if /i "%~1"=="--managed-ai-root" set "MODE=managed"
if /i "%~1"=="--print-paths"     set "MODE=paths"
if /i "%~1"=="--cuda"            set "TORCH_MODE=yes"
if /i "%~1"=="--cpu"             set "TORCH_MODE=no"
if /i "%~1"=="--piano2jp-py"     goto ARG_PIANO_PY
if /i "%~1"=="--piano2jp-pm2s"   goto ARG_PIANO_PM2S
if /i "%~1"=="--help"            goto USAGE
if /i "%~1"=="-h"                goto USAGE
shift
goto ARGS
:ARG_PIANO_PY
if "%~2"=="" goto ARG_NEED_VALUE
set "PIANO_PY_OPT=%~2"
shift
shift
goto ARGS
:ARG_PIANO_PM2S
if "%~2"=="" goto ARG_NEED_VALUE
set "PIANO_PM2S_OPT=%~2"
shift
shift
goto ARGS
:ARG_NEED_VALUE
echo   [X] --piano2jp-py / --piano2jp-pm2s 后面需要跟一个路径
exit /b 2
:USAGE
echo 用法: install.cmd [模式] [--cpu^|--cuda]
echo.
echo   （无）              检查公共依赖 + 缺则补网页依赖 + 只检测转写运行时
echo   --web-deps-only    只装网页依赖
echo   --runtime          显式供给转写运行时（复用优先，缺才建 venv）
echo   --managed-ai-root  旧一键托管布局：clone/更新 + 网页依赖 + 托管运行时
echo   --print-paths      只打印路径，不执行命令
echo   --piano2jp-py PY   纯钢琴双手谱解释器（已装 transkun 的 Python），写入设置文件
echo   --piano2jp-pm2s DIR 纯钢琴 PM2S 仓库（含 pm2s\ 目录），写入设置文件
exit /b 0
:ARGSDONE

rem ---------- 位置 ----------
if exist "%TOOLS%score-browser\server.py" (set "REPO=1") else (set "REPO=0")
if "%REPO%"=="1" if exist "%TOOLS%score-browser\local-env.cmd" call "%TOOLS%score-browser\local-env.cmd"

rem 旧聚合根：只来自显式 SHEET2JP_AI_ROOT，或可识别的 <AI>\tools\jianpu-craft 旧布局。
set "AI_ROOT="
if defined SHEET2JP_AI_ROOT set "AI_ROOT=%SHEET2JP_AI_ROOT%"
if "%REPO%"=="1" if not defined AI_ROOT (
  for %%I in ("%TOOLS%.") do set "_T_NAME=%%~nxI"
  for %%I in ("%TOOLS%..") do set "_T_PARENT=%%~nxI"
  for %%I in ("%TOOLS%..\..") do set "_AI_CAND=%%~fI"
  if /i "!_T_NAME!"=="jianpu-craft" if /i "!_T_PARENT!"=="tools" (
    if exist "!_AI_CAND!\models\audio\sheetsage2-refined" set "AI_ROOT=!_AI_CAND!"
    if not defined AI_ROOT if exist "!_AI_CAND!\outputs\audio\sheetsage2" set "AI_ROOT=!_AI_CAND!"
    if not defined AI_ROOT if exist "!_AI_CAND!\vendor\TIFA" set "AI_ROOT=!_AI_CAND!"
  )
  set "_T_NAME="
  set "_T_PARENT="
  set "_AI_CAND="
)
if "%REPO%"=="0" (
  if not defined AI_ROOT for %%I in ("%TOOLS%.") do set "AI_ROOT=%%~fI"
  set "TOOLS=!AI_ROOT!\tools\jianpu-craft\"
)
if defined AI_ROOT (set "AI_ROOT_SHOW=%AI_ROOT%") else (set "AI_ROOT_SHOW=（未识别，不猜父目录）")
if not defined MODE if "%REPO%"=="1" set "MODE=detect"
if not defined MODE set "MODE=managed"

rem ---------- 各类根（与 install.sh / start-sheetsage2.* 同一套优先级）----------
set "DATA_ROOT="
if defined SHEETSAGE2_OUT_ROOT set "DATA_ROOT=%SHEETSAGE2_OUT_ROOT%"
if not defined DATA_ROOT if defined JIANPU_DATA_HOME set "DATA_ROOT=%JIANPU_DATA_HOME%"
if not defined DATA_ROOT if defined AI_ROOT set "DATA_ROOT=%AI_ROOT%\outputs\audio\sheetsage2"
rem 全新布局：与 server 的 ROOT 同目录；想留在项目里就设 JIANPU_DATA_HOME
if not defined DATA_ROOT if defined LOCALAPPDATA set "DATA_ROOT=%LOCALAPPDATA%\JianpuCraft\data"
if not defined DATA_ROOT set "DATA_ROOT=%USERPROFILE%\AppData\Local\JianpuCraft\data"
if not defined JIANPU_RUNTIME_HOME if defined LOCALAPPDATA set "JIANPU_RUNTIME_HOME=%LOCALAPPDATA%\JianpuCraft\runtime"
if not defined JIANPU_RUNTIME_HOME set "JIANPU_RUNTIME_HOME=%USERPROFILE%\AppData\Local\JianpuCraft\runtime"
if not defined REFINED_ROOT if defined AI_ROOT set "REFINED_ROOT=%AI_ROOT%\models\audio\sheetsage2-refined"
if not defined REFINED_ROOT set "REFINED_ROOT=%JIANPU_RUNTIME_HOME%"
if not defined REFINED_PKG set "REFINED_PKG=%REFINED_ROOT%\SheetSage2-Refined"
set "VENV=%REFINED_ROOT%\venv"
set "VENV_PY=%VENV%\Scripts\python.exe"

rem ---------- 纯钢琴双手谱环境（可选）：设置文件 > 安装参数 > 环境变量 > 自动探测 ----------
set "_P2J_PY_IN="
if defined PIANO2JP_PY set "_P2J_PY_IN=%PIANO2JP_PY%"
if defined PIANO_PY_OPT set "_P2J_PY_IN=%PIANO_PY_OPT%"
set "_P2J_PM2S_IN="
if defined PM2S_REPO set "_P2J_PM2S_IN=%PM2S_REPO%"
if defined PIANO2JP_PM2S_REPO set "_P2J_PM2S_IN=%PIANO2JP_PM2S_REPO%"
if defined PIANO_PM2S_OPT set "_P2J_PM2S_IN=%PIANO_PM2S_OPT%"
if defined PIANO_PY_OPT if not exist "%PIANO_PY_OPT%" (
  echo   [X] 纯钢琴双手谱 Python 解释器不存在：%PIANO_PY_OPT%
  exit /b 2
)
if defined PIANO_PM2S_OPT if not exist "%PIANO_PM2S_OPT%\pm2s" (
  echo   [X] PM2S 仓库无效（缺少 pm2s\ 目录）：%PIANO_PM2S_OPT%
  exit /b 2
)
if not defined PIANO_PY_OPT if defined PIANO2JP_PY if not exist "%PIANO2JP_PY%" echo   [!] PIANO2JP_PY 指向的解释器不存在：%PIANO2JP_PY%
if not defined PIANO_PM2S_OPT if defined PIANO2JP_PM2S_REPO if not exist "%PIANO2JP_PM2S_REPO%\pm2s" echo   [!] PIANO2JP_PM2S_REPO 指向的目录缺少 pm2s\：%PIANO2JP_PM2S_REPO%
set "P2J_PY_SHOW="
set "P2J_PY_SRC="
set "P2J_PM2S_SHOW="
set "P2J_PM2S_SRC="
if exist "!TOOLS!score-browser\piano2jp_config.py" (
  where python >nul 2>&1
  if not errorlevel 1 (
    set "PIANO2JP_PY=!_P2J_PY_IN!"
    set "PIANO2JP_PM2S_REPO=!_P2J_PM2S_IN!"
    for /f "usebackq tokens=1,* delims==" %%A in (`python "!TOOLS!score-browser\piano2jp_config.py" --settings-file "!DATA_ROOT!\.settings.json" --describe 2^>nul`) do (
      if /i "%%A"=="py" set "P2J_PY_SHOW=%%B"
      if /i "%%A"=="py_source" set "P2J_PY_SRC=%%B"
      if /i "%%A"=="pm2s" set "P2J_PM2S_SHOW=%%B"
      if /i "%%A"=="pm2s_source" set "P2J_PM2S_SRC=%%B"
    )
  )
)
if not defined P2J_PY_SRC if defined _P2J_PY_IN set "P2J_PY_SHOW=!_P2J_PY_IN!"
if not defined P2J_PY_SRC if defined _P2J_PY_IN set "P2J_PY_SRC=env"
if not defined P2J_PY_SRC set "P2J_PY_SRC=unset"
if not defined P2J_PM2S_SRC if defined _P2J_PM2S_IN set "P2J_PM2S_SHOW=!_P2J_PM2S_IN!"
if not defined P2J_PM2S_SRC if defined _P2J_PM2S_IN set "P2J_PM2S_SRC=env"
if not defined P2J_PM2S_SRC set "P2J_PM2S_SRC=unset"
set "P2J_PY_SRC_SHOW=未配置"
if "!P2J_PY_SRC!"=="settings" set "P2J_PY_SRC_SHOW=设置文件"
if "!P2J_PY_SRC!"=="env" set "P2J_PY_SRC_SHOW=环境变量"
if "!P2J_PY_SRC!"=="auto" set "P2J_PY_SRC_SHOW=自动探测"
set "P2J_PM2S_SRC_SHOW=未配置"
if "!P2J_PM2S_SRC!"=="settings" set "P2J_PM2S_SRC_SHOW=设置文件"
if "!P2J_PM2S_SRC!"=="env" set "P2J_PM2S_SRC_SHOW=环境变量"
if "!P2J_PM2S_SRC!"=="auto" set "P2J_PM2S_SRC_SHOW=自动探测"
set "P2J_PY_DISP=!P2J_PY_SHOW!"
if not defined P2J_PY_DISP set "P2J_PY_DISP=（未配置）"
set "P2J_PM2S_DISP=!P2J_PM2S_SHOW!"
if not defined P2J_PM2S_DISP set "P2J_PM2S_DISP=（未配置）"

echo 简谱工坊 · 模式：!MODE!（仓库内=!REPO!）
echo   tools      : !TOOLS!
echo   旧聚合根    : !AI_ROOT_SHOW!
echo   产物根      : !DATA_ROOT!
echo   运行时目录  : !JIANPU_RUNTIME_HOME!
echo   Refined 代码: !REFINED_PKG!
echo   venv 目标   : !VENV!
echo   纯钢琴Python: !P2J_PY_DISP!（!P2J_PY_SRC_SHOW!）
echo   纯钢琴PM2S  : !P2J_PM2S_DISP!（!P2J_PM2S_SRC_SHOW!）
echo.
if /i "!MODE!"=="paths" (
  echo （--print-paths：以上为解析结果，未执行任何命令）
  exit /b 0
)

if /i "!MODE!"=="web"     goto MODE_WEB
if /i "!MODE!"=="runtime" goto MODE_RUNTIME
if /i "!MODE!"=="managed" goto MODE_MANAGED
goto MODE_DETECT

rem ---------------------------------------------------------------- 检测模式
:MODE_DETECT
echo   ==== [1/3] 公共依赖（只检查）====
call :CHECK_COMMON_WARN
echo.
echo   ==== [2/3] 网页依赖 ====
call :WEB_DEPS
echo.
echo   ==== [3/3] 转写运行时 ====
call :DETECT_RUNTIME
goto DONE

rem ------------------------------------------------------------ 只装网页依赖
:MODE_WEB
call :WEB_DEPS
goto DONE

rem ------------------------------------------------------------ 供给运行时
:MODE_RUNTIME
call :PROVISION_RUNTIME
goto DONE

rem ---------------------------------------------------------------- 托管安装
:MODE_MANAGED
echo   ==== [1/5] winget ====
where winget >nul 2>&1
if errorlevel 1 (
  echo   [X] 没有 winget：请从 Microsoft Store 装“应用安装程序”，或手动装 Git / Node LTS / Python / FFmpeg
  goto DONE
)
echo   ==== [2/5] winget 安装公共依赖（已装的直接跳过）====
where git >nul 2>&1
if errorlevel 1 (winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements) else (echo   Git      已在 PATH，跳过)
where node >nul 2>&1
if errorlevel 1 (winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements) else (echo   Node LTS 已在 PATH，跳过)
python -V >nul 2>&1
if errorlevel 1 (winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements) else (echo   Python   已在 PATH，跳过)
where ffmpeg >nul 2>&1
if errorlevel 1 (winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements) else (echo   FFmpeg   已在 PATH，跳过)
set "PATH=%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"

echo   ==== [3/5] 代码 ====
set "TOOLS_NB=!TOOLS!"
if "!TOOLS_NB:~-1!"=="\" set "TOOLS_NB=!TOOLS_NB:~0,-1!"
if not exist "!TOOLS_NB!\score-browser\server.py" (
  dir /b "!TOOLS_NB!" >nul 2>&1
  if not errorlevel 1 (
    echo   [X] 目标目录非空且不像简谱工坊：!TOOLS_NB!
    goto DONE
  )
  git clone https://github.com/Reisen305/jianpu-craft.git "!TOOLS_NB!"
  if errorlevel 1 (
    echo   [X] git clone 失败（私有仓库需要登录授权）
    goto DONE
  )
) else (
  echo   tools 已存在，自动更新（git pull --ff-only）...
  git -C "!TOOLS_NB!" pull --ff-only
  if errorlevel 1 echo   [!] 自动更新没成功（本地改过或没网），继续用现有代码
)
if not exist "!REFINED_ROOT!\SheetSage2-Refined\sheetsage2_refined\__main__.py" (
  git clone https://github.com/anime-song/SheetSage2-Refined "!REFINED_ROOT!\SheetSage2-Refined"
  if errorlevel 1 echo   [X] clone Refined 失败（检查网络）
) else (
  echo   更新 Refined 代码（git pull --ff-only）...
  git -C "!REFINED_ROOT!\SheetSage2-Refined" pull --ff-only
  if errorlevel 1 echo   [!] Refined 自动更新没成功，继续用现有代码
)
echo.
echo   ==== [4/5] 转写运行时 ====
call :PROVISION_RUNTIME
echo.
echo   ==== [5/5] 网页依赖 ====
call :WEB_DEPS
goto DONE

rem ---------------------------------------------------------------- 子过程
:CHECK_COMMON_WARN
where git >nul 2>&1    && echo   git     : OK || echo   [!] 没有 git（托管安装才需要）
where node >nul 2>&1   && echo   Node    : OK || echo   [!] 没有 node（简谱排版要 Node 18+）
where python >nul 2>&1 && echo   Python  : OK || echo   [!] 没有 python（只影响转写运行时）
where ffmpeg >nul 2>&1 && echo   FFmpeg  : OK || echo   [!] 没有 ffmpeg（m4a/aac/wma 转写前要转 wav）
goto :eof

:WEB_DEPS
echo   网页依赖（sheet2jp/npm）
where npm >nul 2>&1
if errorlevel 1 (
  echo   [!] 没有 npm：装好 Node 后重开窗口，或手动到 !TOOLS!sheet2jp 执行 npm install
  goto :eof
)
if exist "!TOOLS!sheet2jp\node_modules\jpfun\dist\index.js" (
  echo   jpfun 已在，跳过
  goto :eof
)
pushd "!TOOLS!sheet2jp"
call npm install --no-audit --no-fund
set "NPM_RC=!errorlevel!"
popd
if not "!NPM_RC!"=="0" echo   [!] npm install 没成功；可换镜像：npm install --registry=https://registry.npmmirror.com
goto :eof

:FIND_CONDA
rem 找常见 conda 的 sheetsage2 / sheetsage2-gpu；结果放 CONDA_PY
set "CONDA_PY="
for %%B in ("%USERPROFILE%\miniconda3" "%USERPROFILE%\anaconda3" "%USERPROFILE%\miniforge3" "%ProgramData%\miniconda3" "%ProgramData%\anaconda3") do (
  if not defined CONDA_PY if exist "%%~B\envs\sheetsage2\python.exe" set "CONDA_PY=%%~B\envs\sheetsage2\python.exe"
  if not defined CONDA_PY if exist "%%~B\envs\sheetsage2-gpu\python.exe" set "CONDA_PY=%%~B\envs\sheetsage2-gpu\python.exe"
)
goto :eof

:DETECT_RUNTIME
echo   转写运行时（只读检测）
set "FOUND_PY="
if defined REFINED_PY if exist "!REFINED_PY!" set "FOUND_PY=!REFINED_PY!"
if not defined FOUND_PY if exist "!VENV_PY!" set "FOUND_PY=!VENV_PY!"
if not defined FOUND_PY (
  call :FIND_CONDA
  if defined CONDA_PY set "FOUND_PY=!CONDA_PY!"
)
if defined FOUND_PY (
  echo   REFINED_PY  : !FOUND_PY!
  "!FOUND_PY!" -c "import torch;print(torch.__version__)" 2>nul
  if errorlevel 1 echo   [!] 这个解释器里没有可用的 torch
) else (
  echo   未发现可用解释器：需要时用 --runtime 显式供给（不会自动建）
)
for %%E in ("!REFINED_ROOT!\venv-rocm10" "!REFINED_ROOT!\venv-rocm" "!REFINED_ROOT!\venv") do (
  if exist "%%~E\Scripts\python.exe" echo   已有环境    : %%~E
)
goto :eof

:PROVISION_RUNTIME
echo   转写运行时（显式供给）
set "USE_PY="
if defined REFINED_PY if exist "!REFINED_PY!" set "USE_PY=!REFINED_PY!"
if not defined USE_PY if exist "!VENV_PY!" set "USE_PY=!VENV_PY!"
if not defined USE_PY (
  call :FIND_CONDA
  if defined CONDA_PY set "USE_PY=!CONDA_PY!"
)
if defined USE_PY (
  echo   复用：!USE_PY!（不安装、不换 torch）
  "!USE_PY!" -c "import torch;print(torch.__version__)" 2>nul
  if errorlevel 1 echo   [!] 这个解释器里没有可用的 torch：按约定不擅自装进别人的环境
  goto :eof
)
python -V >nul 2>&1
if errorlevel 1 (
  echo   [X] 没有 python：先装 Python 3.12（winget install --id Python.Python.3.12 -e）
  goto :eof
)
echo   未发现现成解释器，建 venv：!VENV!
python -m venv "!VENV!"
if errorlevel 1 (
  echo   [X] 建 venv 失败
  goto :eof
)
"!VENV_PY!" -m pip install --upgrade pip >nul 2>&1
if "!TORCH_MODE!"=="yes" (
  set "TORCH_INDEX_URL=https://download.pytorch.org/whl/cu126"
  if defined TORCH_INDEX set "TORCH_INDEX_URL=!TORCH_INDEX!"
  echo   装 CUDA 版 torch（约 3GB）...
  rem Tsumugi-Chords 0.2.0 仍依赖公开 torch.jit.script；torch 2.16 已移除。
  "!VENV_PY!" -m pip install torch==2.14.1 torchaudio==2.11.0 --index-url "!TORCH_INDEX_URL!"
) else (
  echo   装 CPU 版 torch（约 300MB）...
  "!VENV_PY!" -m pip install torch==2.14.1 torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cpu
)
if errorlevel 1 (
  echo   [X] 装 torch 失败：检查网络或 TORCH_INDEX
  goto :eof
)
"!VENV_PY!" -m pip install soundfile safetensors huggingface_hub
"!VENV_PY!" -c "import tsumugi_chords" >nul 2>&1
if errorlevel 1 (
  rem --no-deps 必须留着，否则会从 git 重装 Refined 和 torch
  "!VENV_PY!" -m pip install --no-deps "git+https://github.com/anime-song/Tsumugi-Chords@v0.2.0"
  "!VENV_PY!" -m pip install scipy numba mir_eval hf_xet
)
"!VENV_PY!" -c "import tsumugi_genres" >nul 2>&1
if errorlevel 1 "!VENV_PY!" -m pip install --no-deps "git+https://github.com/anime-song/Tsumugi-Genres@v0.2.0"
goto :eof

:DONE
if defined PIANO_PY_OPT goto SAVE_PIANO_CFG
if defined PIANO_PM2S_OPT goto SAVE_PIANO_CFG
goto DONE_SHOW

:SAVE_PIANO_CFG
set "_P2J_WRITE_PY="
where python >nul 2>&1 && set "_P2J_WRITE_PY=python"
if not defined _P2J_WRITE_PY if defined PIANO_PY_OPT if exist "%PIANO_PY_OPT%" set "_P2J_WRITE_PY=%PIANO_PY_OPT%"
if not defined _P2J_WRITE_PY (
  echo   [X] 写入纯钢琴环境设置需要 Python（或提供一个可执行的 --piano2jp-py）
  goto DONE_SHOW
)
if not exist "!TOOLS!score-browser\piano2jp_config.py" (
  echo   [X] 找不到 !TOOLS!score-browser\piano2jp_config.py
  goto DONE_SHOW
)
if defined PIANO_PY_OPT if defined PIANO_PM2S_OPT goto SAVE_PIANO_BOTH
if defined PIANO_PY_OPT goto SAVE_PIANO_PY
if defined PIANO_PM2S_OPT goto SAVE_PIANO_PM2S
goto DONE_SHOW
:SAVE_PIANO_BOTH
"!_P2J_WRITE_PY!" "!TOOLS!score-browser\piano2jp_config.py" --settings-file "!DATA_ROOT!\.settings.json" --save-settings --py "!PIANO_PY_OPT!" --pm2s-repo "!PIANO_PM2S_OPT!"
if errorlevel 1 goto SAVE_PIANO_FAIL
goto SAVE_PIANO_OK
:SAVE_PIANO_PY
"!_P2J_WRITE_PY!" "!TOOLS!score-browser\piano2jp_config.py" --settings-file "!DATA_ROOT!\.settings.json" --save-settings --py "!PIANO_PY_OPT!"
if errorlevel 1 goto SAVE_PIANO_FAIL
goto SAVE_PIANO_OK
:SAVE_PIANO_PM2S
"!_P2J_WRITE_PY!" "!TOOLS!score-browser\piano2jp_config.py" --settings-file "!DATA_ROOT!\.settings.json" --save-settings --pm2s-repo "!PIANO_PM2S_OPT!"
if errorlevel 1 goto SAVE_PIANO_FAIL
goto SAVE_PIANO_OK
:SAVE_PIANO_FAIL
echo   [!] 写入纯钢琴环境设置失败：!DATA_ROOT!\.settings.json
goto DONE_SHOW
:SAVE_PIANO_OK
echo   纯钢琴双手谱环境已写入设置文件：!DATA_ROOT!\.settings.json
goto DONE_SHOW

:DONE_SHOW
echo.
echo   ==== 完成（!MODE!）====
echo     转写：!TOOLS!start-sheetsage2.cmd "音频"
echo     网页：!TOOLS!score-browser\start-score-browser.cmd
if /i not "!MODE!"=="paths" if not defined REFINED_PY echo     运行时：用 --runtime 供给，或在 local-env.cmd 指定 REFINED_PY
if /i not "!MODE!"=="paths" if "!P2J_PY_SRC!"=="unset" echo     纯钢琴双手谱：可选，用 --piano2jp-py / --piano2jp-pm2s 或在设置页填写
if "%ORIG_ARGS%"=="" pause
exit /b 0
