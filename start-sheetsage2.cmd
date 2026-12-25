@echo off
rem cmd.exe 解析批处理是按字节偏移跳行的。UTF-8 无 BOM 的中文行会让偏移算错，轻则 echo 文字被吞，重则残片被当成命令执行（'xxx' is not recognized）。
rem 所以本文件必须存成 GBK(CP936)，且只能在 Linux/编辑器里按 GBK 打开。
rem 改编码请用：iconv -f UTF-8 -t GBK；不要改回 chcp 65001。
chcp 936 >nul 2>&1
setlocal EnableExtensions EnableDelayedExpansion
title 简谱工坊 - 音频转乐谱 / 简谱 / 五线谱

rem ===========================================================================
rem  SheetSage2 Windows 启动器（2026-10-24 精简版：仅 SheetSage2-Refined）
rem
rem  转写引擎 SheetSage2-Refined（base 引擎已退役，归档于 AI\_backup-241024）：
rem    代码   %AI_ROOT%\models\audio\sheetsage2-refined\SheetSage2-Refined
rem    venv   %AI_ROOT%\models\audio\sheetsage2-refined\venv
rem           （自带 torch/torchaudio + soundfile/safetensors/huggingface_hub；
rem            install.cmd 默认装 CPU 版，可用 --cuda 装 CUDA 版）
rem    权重   HuggingFace 缓存（经 hf-mirror 解析，缺失时自动下载 2.9GB）；
rem           也可以放本地目录并把 REFINED_MODEL 指过去（须含 config.json）
rem    三处均可用环境变量 REFINED_PKG / REFINED_PY / REFINED_MODEL 覆盖
rem
rem  用法：双击运行；把音频文件拖到图标上＝转写；把已转写目录拖上去＝只排简谱。
rem  命令行参数（score-browser 网页转写队列也走这套开关）：
rem    start-sheetsage2.cmd "音频文件" [--output "输出目录"]
rem    start-sheetsage2.cmd --jianpu-only "已转写目录"
rem    可选开关：
rem      --jianpu-staff               顺便排五线谱
rem      --jianpu-octave auto|0|-1|1  谱面八度
rem      --jianpu-all-voices          多声部入口（stem 出两行，普通转写合并成完整旋律）
rem      --melody-only                只留主旋律（不要和弦；默认就是这样）
rem      --chords                     简谱标和弦，并跑 Tsumugi-Chords 换源
rem      --no-key-head                不跑 0.5.0 调性头（key.lab 用解码器那份，快约 40 秒）
rem      --no-chords-tsumugi          不跑 Tsumugi-Chords（只有 --chords 才会跑），chord.lab 用 Refined 那份
rem      --no-genres                  不跑 Tsumugi-Genres（题材标签；默认跑，结果写 genres.json）
rem      --no-jianpu                  只转写不排简谱（纯钢琴流程取结构标签用）
rem      --device cpu|auto|cuda[:N]   转写设备（默认 cpu；auto=有 CUDA 才用；失败自动退 CPU）
rem
rem  目录约定（默认仓库内 outputs；旧 <AI> 聚合布局在显式或可识别时沿用）：
rem    AI\tools\jianpu-craft\start-sheetsage2.cmd  本脚本
rem    AI\tools\jianpu-craft\sheet2jp\                   简谱插件
rem    AI\tools\jianpu-craft\audio\refined_transcribe.py Refined JSON → lab 转换层
rem    AI\tools\jianpu-craft\audio\SheetSage2\           五线谱渲染器子集（abcjs + playwright）
rem    AI\tools\jianpu-craft\audio\samples\              示例音频
rem    AI\models\audio\sheetsage2-refined\  Refined 代码 + venv
rem    AI\outputs\audio\sheetsage2\         转写与简谱产物
rem ===========================================================================

rem ---------- 路径推导（与 install.sh / start-sheetsage2.sh 同一套优先级）----------
set "TOOLS=%~dp0"
rem 机器本地覆盖（不入库）：与 install.cmd / start-score-browser.cmd 共用同一份。
if exist "%TOOLS%score-browser\local-env.cmd" call "%TOOLS%score-browser\local-env.cmd"

rem 旧聚合根：只来自显式 SHEET2JP_AI_ROOT，或可识别的 <AI>\tools\jianpu-craft 旧布局。
rem 任意目录 clone 出来的仓库不再把父目录当作 AI 根（E5）。
set "AI_ROOT="
if defined SHEET2JP_AI_ROOT set "AI_ROOT=%SHEET2JP_AI_ROOT%"
if not defined AI_ROOT (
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
if defined AI_ROOT (set "AI_ROOT_SHOW=%AI_ROOT%") else (set "AI_ROOT_SHOW=（未识别，不猜父目录）")

set "PLUGIN=%TOOLS%sheet2jp"
rem 产物根：SHEETSAGE2_OUT_ROOT > JIANPU_DATA_HOME > 旧聚合 <AI>\outputs\audio\sheetsage2 > 仓库内 outputs\
if defined SHEETSAGE2_OUT_ROOT set "OUT_ROOT=%SHEETSAGE2_OUT_ROOT%"
if not defined OUT_ROOT if defined JIANPU_DATA_HOME set "OUT_ROOT=%JIANPU_DATA_HOME%"
if not defined OUT_ROOT if defined AI_ROOT set "OUT_ROOT=%AI_ROOT%\outputs\audio\sheetsage2"
rem 全新布局：与 server 的 ROOT 同目录（%LOCALAPPDATA%\JianpuCraft\data）；想留在项目里就设 JIANPU_DATA_HOME
if not defined OUT_ROOT if defined LOCALAPPDATA set "OUT_ROOT=%LOCALAPPDATA%\JianpuCraft\data"
if not defined OUT_ROOT set "OUT_ROOT=%USERPROFILE%\AppData\Local\JianpuCraft\data"
set "REFINED_TPY=%TOOLS%audio\refined_transcribe.py"
set "SAMPLE_DIR=%TOOLS%audio\samples"

rem ---------- Refined 位置（REFINED_ROOT / REFINED_PKG / REFINED_PY / REFINED_MODEL 均可覆盖）----------
rem 旧聚合布局用 <AI>\models\audio\sheetsage2-refined；全新布局用非漫游的 %LOCALAPPDATA%\JianpuCraft\runtime
if not defined REFINED_ROOT if defined AI_ROOT set "REFINED_ROOT=%AI_ROOT%\models\audio\sheetsage2-refined"
if not defined REFINED_ROOT if defined JIANPU_RUNTIME_HOME set "REFINED_ROOT=%JIANPU_RUNTIME_HOME%"
if not defined REFINED_ROOT set "REFINED_ROOT=%LOCALAPPDATA%\JianpuCraft\runtime"
if not defined REFINED_PKG set "REFINED_PKG=%REFINED_ROOT%\SheetSage2-Refined"
rem 解释器：显式 REFINED_PY 最高；否则安装根 venv；再发现现成 conda 环境（不新建、不覆盖）
if not defined REFINED_PY if exist "%REFINED_ROOT%\venv\Scripts\python.exe" set "REFINED_PY=%REFINED_ROOT%\venv\Scripts\python.exe"
if not defined REFINED_PY (
  for %%B in ("%USERPROFILE%\miniconda3" "%USERPROFILE%\anaconda3" "%USERPROFILE%\miniforge3" "%ProgramData%\miniconda3" "%ProgramData%\anaconda3") do (
    if not defined REFINED_PY if exist "%%~B\envs\sheetsage2\python.exe" set "REFINED_PY=%%~B\envs\sheetsage2\python.exe"
    if not defined REFINED_PY if exist "%%~B\envs\sheetsage2-gpu\python.exe" set "REFINED_PY=%%~B\envs\sheetsage2-gpu\python.exe"
  )
)
if not defined REFINED_PY set "REFINED_PY=%REFINED_ROOT%\venv\Scripts\python.exe"
rem 辅助模型（sections/keys）可选 GPU：有 venv-rocm 且 torch 认卡就走 cuda，失败由 aux_head.py 自退 cpu
rem prefer venv-rocm10 (ROCm 10.x) over venv-rocm (ROCm 7.x)
if not defined REFINED_GPU_PY set "REFINED_GPU_PY=%REFINED_ROOT%\venv-rocm\Scripts\python.exe"
if exist "%REFINED_ROOT%\venv-rocm10\Scripts\python.exe" set "REFINED_GPU_PY=%REFINED_ROOT%\venv-rocm10\Scripts\python.exe"
set "R_AUX_PY=%REFINED_PY%"
set "R_AUX_DEV=cpu"
if exist "%REFINED_GPU_PY%" (
  "%REFINED_GPU_PY%" -c "import torch,sys; sys.exit(0 if torch.cuda.is_available() else 1)" >nul 2>&1
  if not errorlevel 1 (
    set "R_AUX_PY=%REFINED_GPU_PY%"
    set "R_AUX_DEV=cuda"
  )
)
if not defined REFINED_MODEL set "REFINED_MODEL=%REFINED_ROOT%\model"
set "REFINED_HUB=anime-song/SheetSage2-Refined"
rem 转写设备：cpu（默认）/ auto（torch 报 CUDA 可用才用 cuda）/ cuda[:N]
rem 默认 CPU：NVIDIA 上未实测，长曲/小显存可能 OOM；GPU 那趟失败会自动退 CPU 重试
if not defined REFINED_DEVICE set "REFINED_DEVICE=cpu"
rem 直连 huggingface.co 会 502，refined 相关操作一律走国内镜像
set "HF_ENDPOINT=https://hf-mirror.com"
rem hf-mirror 下 Xet 传输容易卡在 .incomplete；默认走普通 HTTP，显式设 0 可恢复 Xet
if not defined HF_HUB_DISABLE_XET set "HF_HUB_DISABLE_XET=1"

rem ---------- Tsumugi-Chords（可选和弦换源；环境变量 TSUMUGI_PY / TSUMUGI_MODEL 覆盖）----------
rem 默认用 Refined 那份 venv（install.cmd 会把包 --no-deps 装进去）；另建独立 venv 就设 TSUMUGI_PY 指过去
if not defined TSUMUGI_MODEL set "TSUMUGI_MODEL=anime-song/Tsumugi-Chords"
if not defined TSUMUGI_PY (
  set "TSUMUGI_PY=%REFINED_ROOT%\tsumugi-venv\Scripts\python.exe"
  if not exist "!TSUMUGI_PY!" set "TSUMUGI_PY=%REFINED_PY%"
)
rem 只有 --chords（MELODY_ONLY=0）才真跑；默认只留主旋律，chord.lab 用 Refined 那份
set "CHORDS_TSUMUGI=1"
rem 题材标签 Tsumugi-Genres：默认跑（只多一遍编码器前向）；解释器在 :RUN_GENRES 里另找
if not defined TSUMUGI_GENRES_MODEL set "TSUMUGI_GENRES_MODEL=anime-song/Tsumugi-Genres"
set "GENRES_TSUMUGI=1"

rem ---------- 工具路径兜底 ----------
for %%D in (
  "%LOCALAPPDATA%\nodejs"
  "%LOCALAPPDATA%\ffmpeg\bin"
  "%ProgramFiles%\nodejs"
  "%ProgramFiles%\ffmpeg\bin"
) do (
  if exist "%%~D\" set "PATH=%%~D;!PATH!"
)
for %%D in (
  "%LOCALAPPDATA%\Programs\Python\Python312"
  "%LOCALAPPDATA%\Programs\Python\Python312\Scripts"
) do (
  if exist "%%~D\" set "PATH=!PATH!;%%~D"
)

rem ---------- 命令行参数（进入菜单前先剥掉本脚本自己的开关）----------
set "DROPPED="
set "FORCE_MODE="
set "FORCE_DIR="
:ARGLOOP
if "%~1"=="" goto ARGDONE
set "A1=%~1"
if /i "%~1"=="--print-paths" (
  echo   TOOLS        = %TOOLS%
  echo   AI_ROOT      = %AI_ROOT_SHOW%
  echo   OUT_ROOT     = %OUT_ROOT%
  echo   REFINED_ROOT = %REFINED_ROOT%
  echo   REFINED_PKG  = %REFINED_PKG%
  echo   REFINED_PY   = %REFINED_PY%
  exit /b 0
)
if not "!A1:~0,2!"=="--" (
  if not defined DROPPED if exist "!A1!" set "DROPPED=!A1!"
  shift
  goto ARGLOOP
)
if /i "%~1"=="--jianpu-only" (
  set "CLI_EXIT=1"
  set "FORCE_MODE=JIANPU"
  if not "%~2"=="" set "FORCE_DIR=%~2"
  shift
)
if /i "%~1"=="--engine" (
  echo   [!] --engine 已停用：base 引擎已退役，现在只用 refined。
  pause
  shift
)
if /i "%~1"=="--render-only" (
  echo   [!] --render-only 已停用（那是 base 产物的补渲染）；refined 请用菜单 [2] 排五线谱。
  pause
  shift
)
if /i "%~1"=="--output" (
  set "CLI_EXIT=1"
  if not "%~2"=="" set "FORCE_OUT=%~2"
  shift
)
if /i "%~1"=="--melody-only" set "MELODY_CLI=1"
if /i "%~1"=="--chords" set "CHORDS_CLI=1"
if /i "%~1"=="--no-key-head" set "NO_KEY_HEAD=1"
if /i "%~1"=="--no-jianpu" set "NO_JIANPU_CLI=1"
if /i "%~1"=="--no-chords-tsumugi" set "CHORDS_TSUMUGI=0"
if /i "%~1"=="--genres" set "GENRES_TSUMUGI=1"
if /i "%~1"=="--no-genres" set "GENRES_TSUMUGI=0"
if /i "%~1"=="--jianpu-all-voices" set "ALL_CLI=1"
if /i "%~1"=="--jianpu-staff" set "STAFF_CLI=1"
if /i "%~1"=="--jianpu-octave" (
  set "CLI_EXIT=1"
  if not "%~2"=="" set "OCT_CLI=%~2"
  shift
)
if /i "%~1"=="--device" (
  set "CLI_EXIT=1"
  if not "%~2"=="" set "REFINED_DEVICE=%~2"
  shift
)
rem 兼容 --device=auto 写法
if /i "!A1:~0,9!"=="--device=" (
  set "CLI_EXIT=1"
  set "REFINED_DEVICE=!A1:~9!"
)
if /i "%~1"=="--no-chunk" shift
shift
goto ARGLOOP
:ARGDONE

rem 拖到图标上的是目录 → 只排简谱
if defined DROPPED if exist "!DROPPED!\*" (
  set "FORCE_DIR=!DROPPED!"
  set "DROPPED="
  set "FORCE_MODE=JIANPU"
)
if "%FORCE_MODE%"=="JIANPU" (
  set "OUTDIR=%FORCE_DIR%"
  goto MODE_JIANPU_ONLY
)

:MAIN
cls
echo =====================================================================
echo   简谱工坊 · 音频转乐谱（标注 / 简谱 / 五线谱）
echo   本地离线推理 · 拍点/小节/拍号/和弦经 Refined 精修
echo =====================================================================
echo.
echo   AI 根目录 : %AI_ROOT_SHOW%
echo   输出目录 : %OUT_ROOT%
echo   简谱插件 : %PLUGIN%
echo.
call :CHECK_NODE
call :CHECK_FFMPEG
echo.
echo   ---------------------------------------------------------------
echo   [1] 转写 + 可选排简谱
echo        注：默认不要和弦（简谱不标、也不跑和弦模型）；要就在选项里答 n
echo   [2] 只排简谱     （对已转写目录；refined 与旧 base 产物都支持，
echo        可选五线谱 staff、双声部、音频核对）
echo   [3] 打开输出根目录
echo   [0] 退出
echo   ---------------------------------------------------------------
set "CHOICE="
set /p "CHOICE=   请选择 [1]: "
if not defined CHOICE set "CHOICE=1"
if "%CHOICE%"=="1" goto :MODE_TRANSCRIBE
if "%CHOICE%"=="2" goto :MODE_JIANPU_ONLY
if "%CHOICE%"=="3" goto :MODE_OPEN
if "%CHOICE%"=="0" goto :END
echo   无效选择：%CHOICE%
timeout /t 2 >nul
goto :MAIN

rem ===========================================================================
rem  模式 1：转写（可选 + 简谱）
rem ===========================================================================
:MODE_TRANSCRIBE
set "OPT_MELODY="
set "MELODY_ONLY=1"
set "JE_FROM_LAB=1"
set "DO_JIANPU=1"
if defined NO_JIANPU_CLI set "DO_JIANPU=0"
call :CHECK_REFINED
if "!REF_OK!"=="0" (
  echo.
  echo   [X] Refined 环境不可用，无法转写。请按上面的提示修复后重试。
  goto :TAIL
)
if "!FFMPEG_OK!"=="0" (
  echo.
  echo   [X] 没有可用的 FFmpeg（部分音频格式解码需要）。
  echo       下载 https://www.gyan.dev/ffmpeg/builds/ 的 essentials 包，
  echo       解压后把其中的 bin 目录加入 PATH。
  goto :TAIL
)

echo.
echo   ---- 选择音频 ----
if defined DROPPED (
  set "AUDIO=!DROPPED!"
  set "DROPPED="
  echo   使用拖入的文件：!AUDIO!
  goto :AFTER_AUDIO
)
if exist "%SAMPLE_DIR%" (
  echo   示例音频（仅供参考，回车是输入自己的歌曲）：
  set /a _i=0
  for %%F in ("%SAMPLE_DIR%\*.wav" "%SAMPLE_DIR%\*.mp3" "%SAMPLE_DIR%\*.flac" "%SAMPLE_DIR%\*.m4a") do (
    if exist "%%~fF" (
      set /a _i+=1
      echo     !_i!^) %%~nxF
    )
  )
  echo.
)
set "AUDIO="
set /p "AUDIO=   音频路径（可把文件拖进本窗口）："
if not defined AUDIO (
  echo   [X] 没有输入音频路径。
  goto :TAIL
)
:AFTER_AUDIO
set "AUDIO=%AUDIO:"=%"
if not exist "%AUDIO%" (
  echo   [X] 文件不存在：!AUDIO!
  goto :TAIL
)
for %%A in ("%AUDIO%") do set "AUDIO_NAME=%%~nA"

echo.
echo   ---- 转写选项（回车＝默认）----
echo   （refined 引擎整首统一建模，无需分段；五线谱在排简谱时可选）
if not defined MELODY_CLI if not defined CHORDS_CLI set /p "OPT_MELODY=   简谱里不要和弦标记（只留主旋律）？ [Y/n] "
if /i "!OPT_MELODY!"=="n" set "MELODY_ONLY=0"

rem ---- 简谱选项 ----
call :ASK_JIANPU_OPTIONS

set "OUTDIR="
if defined FORCE_OUT set "OUTDIR=%FORCE_OUT%"
if not defined OUTDIR set /p "OUTDIR=   输出目录（回车＝%OUT_ROOT%\%AUDIO_NAME%）："
if not defined OUTDIR set "OUTDIR=%OUT_ROOT%\%AUDIO_NAME%"
if not exist "%OUTDIR%" mkdir "%OUTDIR%" 2>nul

echo.
echo   ==== 开始转写（SheetSage2-Refined，设备 !REFINED_DEVICE!）====
call :RUN_REFINED "%AUDIO%" "%OUTDIR%"
if not "!REFINE_RC!"=="0" (
  echo.
  echo   [X] 转写失败（退出码 !REFINE_RC!）
  goto :TAIL
)

echo.
echo   转写产物目录：%OUTDIR%
if "%DO_JIANPU%"=="1" call :RUN_JIANPU "%AUDIO%"
goto :TAIL

rem ===========================================================================
rem  模式 2：只排简谱（refined 与旧 base 产物都可以）
rem ===========================================================================
:MODE_JIANPU_ONLY
if "!NODE_OK!"=="0" (
  echo.
  echo   [X] 没有可用的 Node，无法排简谱。
  echo       需要 Node 18 或更高版本（有 dist\cli.mjs 时）/ Node 22.18+（退回 TypeScript 时）。
  echo       下载：https://nodejs.org/
  goto :TAIL
)
set "OUTDIR="
if defined FORCE_DIR (
  set "OUTDIR=%FORCE_DIR%"
  set "FORCE_DIR="
) else if defined DROPPED (
  set "OUTDIR=!DROPPED!"
  set "DROPPED="
)
if not defined OUTDIR set /p "OUTDIR=   SheetSage2 输出目录（转写产物所在）："
if not defined OUTDIR goto :TAIL
set "OUTDIR=%OUTDIR:"=%"
if not exist "%OUTDIR%" (
  echo   [X] 目录不存在：!OUTDIR!
  goto :TAIL
)
rem refined 产物没有 score.abc，只要有 beat.lab / events.tsv / melody lab 就能排
set "HAS_SOURCE=0"
if exist "%OUTDIR%\score.abc" set "HAS_SOURCE=1"
if exist "%OUTDIR%\beat.lab" set "HAS_SOURCE=1"
if exist "%OUTDIR%\events.tsv" set "HAS_SOURCE=1"
if exist "%OUTDIR%\melody_full.lab" set "HAS_SOURCE=1"
if "%HAS_SOURCE%"=="0" (
  echo   [X] !OUTDIR! 里既没有 score.abc，也没有 beat.lab / events.tsv / melody_*.lab。
  echo       这里应该是某首歌的转写产物目录（refined 或旧 base 引擎生成的都可以）。
  goto :TAIL
)
set "DO_JIANPU=1"
set "MELODY_ONLY=1"
set "JE_FROM_LAB=0"
if exist "%OUTDIR%\meter.lab" set "JE_FROM_LAB=1"
call :ASK_JIANPU_OPTIONS
set "AUDIO_HINT="
set /p "AUDIO_HINT=   原始音频路径（回车跳过；用于音频核对与重复小节判读）："
if defined AUDIO_HINT set "AUDIO_HINT=!AUDIO_HINT:"=!"
call :RUN_JIANPU "%AUDIO_HINT%"
goto :TAIL

rem ===========================================================================
rem  模式 3：打开输出目录
rem ===========================================================================
:MODE_OPEN
if exist "%OUT_ROOT%" (
  start "" "%OUT_ROOT%"
) else (
  echo   输出目录还不存在：%OUT_ROOT%
)
goto :TAIL

rem ===========================================================================
rem  子过程
rem ===========================================================================
:CHECK_NODE
set "NODE_OK=0"
set "NODE=node"
where node >nul 2>&1
if errorlevel 1 (
  echo   Node     : 未找到（简谱需要 Node 18+）
  goto :eof
)
for /f "delims=" %%V in ('node -v 2^>nul') do set "NODE_VER=%%V"
set "NEED_MAJOR=18"
set "NEED_MINOR=0"
if not exist "%PLUGIN%\dist\cli.mjs" (
  set "NEED_MAJOR=22"
  set "NEED_MINOR=18"
)
set "NV=!NODE_VER:v=!"
set "NMAJ=0"
set "NMIN=0"
for /f "tokens=1,2 delims=." %%A in ("!NV!") do (
  set "NMAJ=%%A"
  set "NMIN=%%B"
)
if !NMAJ! GTR !NEED_MAJOR! goto :node_fine
if !NMAJ! EQU !NEED_MAJOR! if !NMIN! GEQ !NEED_MINOR! goto :node_fine
echo   Node     : !NODE_VER!  ^(版本过低，简谱需要 !NEED_MAJOR!.!NEED_MINOR!+^)
goto :eof
:node_fine
echo   Node     : !NODE_VER!  ^(%NODE%^)
set "NODE_OK=1"
goto :eof

:CHECK_FFMPEG
set "FFMPEG_OK=0"
set "FFMPEG_PATH="
where ffmpeg >nul 2>&1
if errorlevel 1 (
  echo   FFmpeg   : 未找到  ^(部分音频格式解码需要^)
  goto :eof
)
for /f "delims=" %%P in ('where ffmpeg 2^>nul') do if not defined FFMPEG_PATH set "FFMPEG_PATH=%%P"
echo   FFmpeg   : !FFMPEG_PATH!
set "FFMPEG_OK=1"
goto :eof

rem 检查 Refined 可用性（venv Python + 代码 + 权重）；权重缺失时自动走 hf-mirror 下载
:CHECK_REFINED
set "REF_OK=0"
if not exist "%REFINED_PY%" (
  echo   [!] Refined 运行时缺失：!REFINED_PY!
  echo       已找过：显式 REFINED_PY、!REFINED_ROOT!\venv、常见 conda 的 sheetsage2 环境
  echo       供给：install.cmd --runtime（复用优先，缺才建 venv）；或在 local-env.cmd 指定 REFINED_PY
  goto :eof
)
if not exist "%REFINED_PKG%\sheetsage2_refined\__main__.py" (
  echo   [!] Refined 代码缺失：!REFINED_PKG!
  echo       安装：git clone https://github.com/anime-song/SheetSage2-Refined "!REFINED_PKG!"
  echo       （或用环境变量 REFINED_PKG 指向已有克隆；包目录里应有 sheetsage2_refined\ 文件夹）
  goto :eof
)
rem 0.5.0 的调性头在 sheetsage2_refined\keys.py（2026-10-27 才进仓库）；老克隆没有这个文件，调性头那步会静默失败、退回解码器的 key.lab
if not defined NO_KEY_HEAD if not exist "%REFINED_PKG%\sheetsage2_refined\keys.py" (
  echo   [!] Refined 代码缺调性头模块：%REFINED_PKG%\sheetsage2_refined\keys.py
  echo       更新代码克隆：git -C "%REFINED_PKG%" pull --ff-only
  echo       （不想更新可加 --no-key-head，key.lab 就用解码器那份）
)
rem 权重：本地目录优先（须含 config.json），否则经 HF 缓存解析（命中则瞬时，缺失则自动下载 2.9GB）
if exist "%REFINED_MODEL%\config.json" (
  set "REF_OK=1"
  echo   Refined  : 权重 !REFINED_MODEL!
  goto :eof
)
echo   Refined  : 解析权重（HF 缓存命中则瞬时，首次约 2.9GB，走 hf-mirror）…
set "REFCHK=%TEMP%\ss2ref_model.txt"
"%REFINED_PY%" -c "from huggingface_hub import snapshot_download; print(snapshot_download('%REFINED_HUB%'))" > "%REFCHK%" 2>nul
set "RESOLVED="
set /p "RESOLVED=" <"%REFCHK%"
del "%REFCHK%" >nul 2>&1
if defined RESOLVED if exist "!RESOLVED!\config.json" (
  set "REFINED_MODEL=!RESOLVED!"
  set "REF_OK=1"
  echo   Refined  : 权重 !RESOLVED!
  goto :eof
)
echo   [!] Refined 权重不可用（下载失败或缓存不完整）
goto :eof

rem Refined：转写 → JSON → lab 产物
rem 结果放 %REFINE_RC%；输入 %1=音频 %2=输出目录；全程用 %REFINED_PY%（独立 venv）
:RUN_REFINED
set "R_AUDIO=%~1"
set "R_OUT=%~2"
rem 每次调用都从头攒参数：同一进程里连转两首时，上一首的 sections/keys 路径不能漏进来
set "RJSON="
set "R_SECJSON="
set "R_KEYJSON="
set "R_SECARG="
set "R_KEYARG="
set "HF_ENDPOINT=https://hf-mirror.com"
rem venv 里没 pip install 本包：靠 PYTHONPATH 指向代码克隆，与 .sh 的 PYTHONPATH=$REFINED_PKG 一致，否则 -m sheetsage2_refined 报 No module named
set "PYTHONPATH=%REFINED_PKG%"
"%REFINED_PY%" -c "import torch, torchaudio, numpy, soundfile, safetensors, huggingface_hub" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   [X] Refined venv 缺少依赖：!REFINED_PY!
  echo       修复：!REFINED_PY! -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
  echo             !REFINED_PY! -m pip install -e "!REFINED_PKG!"
  set "REFINE_RC=1"
  goto :eof
)
set "RTMP=%TEMP%\ss2ref_%RANDOM%"
mkdir "%RTMP%" 2>nul
rem 解析转写设备：auto 探测 torch 是否报 CUDA；cuda[:N] 原样交给上游；其余按 cpu。
rem 运行期失败（显存不足等）在 [1/2] 那步退 CPU 重试，这里只判「有没有」。
set "R_DEV=cpu"
if /i "!REFINED_DEVICE!"=="auto" (
  "%REFINED_PY%" -c "import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)" >nul 2>&1
  if not errorlevel 1 set "R_DEV=cuda"
) else (
  if /i "!REFINED_DEVICE!"=="cuda" set "R_DEV=cuda"
  if /i "!REFINED_DEVICE:~0,5!"=="cuda:" set "R_DEV=!REFINED_DEVICE!"
)
set "R_DEV_OK=0"
if /i "!REFINED_DEVICE!"=="cpu" set "R_DEV_OK=1"
if /i "!REFINED_DEVICE!"=="auto" set "R_DEV_OK=1"
if /i "!REFINED_DEVICE!"=="cuda" set "R_DEV_OK=1"
if /i "!REFINED_DEVICE:~0,5!"=="cuda:" set "R_DEV_OK=1"
if "!R_DEV_OK!"=="0" (
  echo   [!] 转写设备取值应为 cpu/auto/cuda[:N]，按 cpu 处理：!REFINED_DEVICE!
  set "R_DEV=cpu"
)
rem libsndfile 读不了的格式（m4a/aac/wma/alac）先转 wav；其它格式做一次全曲解码预检
rem 临时 wav 沿用原歌名（谱面标题取自模型产物 JSON 的 audio 文件名），名字要在转码前取好
set "R_MODEL_IN=%R_AUDIO%"
for %%N in ("%R_AUDIO%") do set "R_BASENAME=%%~nN"
for %%E in ("%R_AUDIO%") do set "R_EXT=%%~xE"
if /i "!R_EXT!"==".m4a" goto M4A_CVT
if /i "!R_EXT!"==".aac" goto M4A_CVT
if /i "!R_EXT!"==".wma" goto M4A_CVT
if /i "!R_EXT!"==".alac" goto M4A_CVT
rem 预检等价于模型第一步 sf.read()：读不通（坏帧或尾部垃圾数据）就改用 FFmpeg 转 wav
"%REFINED_PY%" -c "import sys,soundfile as sf;sf.SoundFile(sys.argv[1]).read(-1,dtype='float32',always_2d=True)" "%R_AUDIO%" >nul 2>&1
if not errorlevel 1 goto AFTER_CVT
echo   [0/2] libsndfile 解码预检失败，先用 FFmpeg 转成 wav…
goto M4A_CVT
:M4A_CVT
where ffmpeg >nul 2>&1
if errorlevel 1 (
  echo   [X] !R_EXT! 格式需要 FFmpeg 转码（本机没找到 ffmpeg）。
  echo       下载 https://www.gyan.dev/ffmpeg/builds/ 的 essentials 包加入 PATH。
  set "REFINE_RC=1"
  goto :eof
)
echo   [0/2] 正在用 FFmpeg 转成 wav（输入：!R_EXT!）…
ffmpeg -y -loglevel error -i "%R_AUDIO%" -ar 44100 -ac 2 "%RTMP%\!R_BASENAME!.wav"
if errorlevel 1 (
  echo   [X] FFmpeg 转换失败。
  set "REFINE_RC=1"
  goto :eof
)
rem 临时文件沿用原歌名（R_BASENAME 在转码前已取好）
set "R_MODEL_IN=%RTMP%\!R_BASENAME!.wav"
:AFTER_CVT
rem 设备预检：GPU 解释器必须能认卡，否则 cuda 那趟会在 CPU torch 上直接失败
set "R_DEV_PY=%REFINED_PY%"
if not "!R_DEV!"=="cpu" (
  if not exist "%REFINED_GPU_PY%" (
    echo   [!] 找不到 GPU 解释器 %REFINED_GPU_PY%，改用 CPU 转写…
    set "R_DEV=cpu"
  ) else (
    "%REFINED_GPU_PY%" -c "import torch,sys; sys.exit(0 if torch.cuda.is_available() else 1)" >nul 2>&1
    if errorlevel 1 (
      echo   [!] GPU 解释器认不到显卡，改用 CPU 转写…
      set "R_DEV=cpu"
    ) else (
      set "R_DEV_PY=%REFINED_GPU_PY%"
    )
  )
)
echo   [1/2] 转写（SheetSage2-Refined，设备 !R_DEV!；长歌约 3-6 分钟）…
if not "!R_DEV!"=="cpu" set "REFINED_DISABLE_CUDNN=1"
if not "!R_DEV!"=="cpu" if not defined REFINED_SDPA_CHUNK set "REFINED_SDPA_CHUNK=128"
"%R_DEV_PY%" "%TOOLS%audio\refined_run.py" "%R_MODEL_IN%" --model "%REFINED_MODEL%" --device "!R_DEV!" --out-dir "%RTMP%"
set "REFINE_RC=!errorlevel!"
if not "!REFINE_RC!"=="0" if not "!R_DEV!"=="cpu" (
  echo   [!] !R_DEV! 那趟没跑成（显存不足或 CUDA 不可用？），退 CPU 再试一次…
  rem 失败那趟可能留半截 JSON，先清掉，免得后面挑到它
  del /q "%RTMP%\*.json" >nul 2>&1
  "%REFINED_PY%" "%TOOLS%audio\refined_run.py" "%R_MODEL_IN%" --model "%REFINED_MODEL%" --device cpu --out-dir "%RTMP%"
  set "REFINE_RC=!errorlevel!"
)
if not "!REFINE_RC!"=="0" (
  rd /s /q "%RTMP%" >nul 2>&1
  goto :eof
)
set "RJSON="
for /f "delims=" %%F in ('dir /b /o-d "%RTMP%\*.json" 2^>nul') do if not defined RJSON set "RJSON=%RTMP%\%%F"
if not defined RJSON (
  echo   [X] Refined 没产出 JSON
  rd /s /q "%RTMP%" >nul 2>&1
  set "REFINE_RC=1"
  goto :eof
)
rem 段落头 + 调性头（NO_KEY_HEAD 时只跑段落头）
set "R_SECARG="
set "R_SECJSON="
set "R_KEYARG="
set "R_KEYJSON="
rem Shared: sections + keys 只算一遍 SheetSage2-Refined encoder；失败按 output 独立回退
rem aux_head 负责 GPU→CPU retry；显式传 --model，不走 HF repo id
if defined NO_KEY_HEAD goto SECTIONS_ONLY_SHARED
pushd "%RTMP%"
"%R_AUX_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\aux_head.py','shared-sections-keys',r'%R_MODEL_IN%','--model',r'%REFINED_MODEL%','--device','!R_AUX_DEV!','--cpu-python',r'%REFINED_PY%','--sections-out-dir',r'%RTMP%\outputs\sections','--keys-out-dir',r'%RTMP%\outputs\keys'],timeout=1200,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode)" >nul 2>&1
popd
for /f "delims=" %%F in ('dir /b /s /o-d "%RTMP%\outputs\sections\*.sections.json" 2^>nul') do if not defined R_SECJSON set "R_SECJSON=%%F"
if not defined R_SECJSON (
  pushd "%RTMP%"
  "%R_AUX_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\aux_head.py','sections',r'%R_MODEL_IN%','--model',r'%REFINED_MODEL%','--device','!R_AUX_DEV!','--cpu-python',r'%REFINED_PY%'],timeout=900,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode)" >nul 2>&1
  popd
  for /f "delims=" %%F in ('dir /b /s /o-d "%RTMP%\outputs\sections\*.sections.json" 2^>nul') do if not defined R_SECJSON set "R_SECJSON=%%F"
)
if defined R_SECJSON set "R_SECARG=--sections-json "%R_SECJSON%""
for /f "delims=" %%F in ('dir /b /s /o-d "%RTMP%\outputs\keys\*.keys.json" 2^>nul') do if not defined R_KEYJSON set "R_KEYJSON=%%F"
if not defined R_KEYJSON (
  pushd "%RTMP%"
  "%R_AUX_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\aux_head.py','keys',r'%R_MODEL_IN%','--model',r'%REFINED_MODEL%','--device','!R_AUX_DEV!','--cpu-python',r'%REFINED_PY%'],timeout=900,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode)" >nul 2>&1
  popd
  for /f "delims=" %%F in ('dir /b /s /o-d "%RTMP%\outputs\keys\*.keys.json" 2^>nul') do if not defined R_KEYJSON set "R_KEYJSON=%%F"
)
if defined R_KEYJSON set "R_KEYARG=--keys-json "%R_KEYJSON%""
if not defined R_KEYJSON echo   [!] 调性头没跑成，key.lab 沿用解码器那份
goto AFTER_KEYS

:SECTIONS_ONLY_SHARED
pushd "%RTMP%"
"%R_AUX_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\aux_head.py','sections',r'%R_MODEL_IN%','--model',r'%REFINED_MODEL%','--device','!R_AUX_DEV!','--cpu-python',r'%REFINED_PY%'],timeout=900,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode)" >nul 2>&1
popd
for /f "delims=" %%F in ('dir /b /s /o-d "%RTMP%\outputs\sections\*.sections.json" 2^>nul') do if not defined R_SECJSON set "R_SECJSON=%%F"
if defined R_SECJSON set "R_SECARG=--sections-json "%R_SECJSON%""
:AFTER_KEYS
echo   [2/2] 转成 lab 产物（beat/downbeat/meter/melody/chord/key/structure）…
"%REFINED_PY%" "%REFINED_TPY%" --json "%RJSON%" --out "%R_OUT%" --audio "%R_AUDIO%" !R_SECARG! !R_KEYARG!
set "REFINE_RC=!errorlevel!"
rem 和弦换源（与 .sh 对等）：Tsumugi-Chords 读刚落盘的 beat/downbeat/key.lab，覆盖写 chord.lab。
rem 必须赶在删临时目录之前：R_MODEL_IN 可能是 %RTMP% 里那份转码 wav。
rem --no-chords-tsumugi、只留主旋律、venv 没装或转写失败时都不跑，chord.lab 沿用 Refined 那份。
if "!REFINE_RC!"=="0" if not "!CHORDS_TSUMUGI!"=="0" if not "!MELODY_ONLY!"=="1" call :RUN_TSUMUGI
if "!REFINE_RC!"=="0" if not "!GENRES_TSUMUGI!"=="0" call :RUN_GENRES
rem 原始模型 JSON 也留一份（.sh 从 e758005 起就存，.cmd 一直漏）：lab 是有损压缩
rem （网格吸附、只挑一条声部、同名相邻段合并），将来改排谱规则可以离线重排、也能跟手改稿对账
mkdir "%R_OUT%\notation" 2>nul
copy /y "%RJSON%" "%R_OUT%\notation\model.json" >nul 2>&1
if defined R_SECJSON copy /y "%R_SECJSON%" "%R_OUT%\notation\model.sections.json" >nul 2>&1
if defined R_KEYJSON copy /y "%R_KEYJSON%" "%R_OUT%\notation\model.keys.json" >nul 2>&1
if not exist "%R_OUT%\notation\model.json" echo   [!] 原始 JSON 没存下（不影响产物）：%RJSON%
rd /s /q "%RTMP%" >nul 2>&1
goto :eof

rem 和弦换源：Tsumugi-Chords（可选）。读 %R_OUT% 的 beat/downbeat/key.lab 覆盖 chord.lab。
rem auto 那趟失败（含超时 900 秒）退 CPU 再试一次（超时 1800 秒），仍失败只提示、不挡转写。
rem 和 Refined 共用一份 venv 时，install.cmd 用 --no-deps 装包，避免重装 torch/Refined。
:RUN_TSUMUGI
if not exist "%TSUMUGI_PY%" (
  echo   [!] 没跑 Tsumugi-Chords（找不到 !TSUMUGI_PY!），和弦沿用 Refined 那份
  goto :eof
)
"%TSUMUGI_PY%" -c "import tsumugi_chords" >nul 2>&1
if errorlevel 1 (
  echo   [!] 没跑 Tsumugi-Chords（venv 里没装这个包），和弦沿用 Refined 那份
  echo       安装：!TSUMUGI_PY! -m pip install --no-deps "git+https://github.com/anime-song/Tsumugi-Chords@v0.2.0"
  echo             !TSUMUGI_PY! -m pip install scipy numba mir_eval hf_xet
  goto :eof
)
if not exist "%R_OUT%\beat.lab" goto :eof
echo   和弦改由 Tsumugi-Chords 供给（symbol，设备 auto）…
"%TSUMUGI_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\chords_tsumugi.py',r'%R_OUT%',r'%R_MODEL_IN%','--notation','symbol','--device','auto','--model',r'%TSUMUGI_MODEL%','--out',r'%R_OUT%\chord.lab'],timeout=900).returncode)"
if not errorlevel 1 goto :eof
echo   [!] auto（GPU）那趟没跑成，退 CPU 再试一次…
"%TSUMUGI_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\chords_tsumugi.py',r'%R_OUT%',r'%R_MODEL_IN%','--notation','symbol','--device','cpu','--model',r'%TSUMUGI_MODEL%','--out',r'%R_OUT%\chord.lab'],timeout=1800).returncode)"
if not errorlevel 1 goto :eof
echo   [!] Tsumugi 和弦没跑成，chord.lab 沿用 Refined 那份
goto :eof

rem 题材标签：Tsumugi-Genres（整首歌 137 路流派分数）。只多一遍编码器前向，失败不挡转写。
rem 解释器不直接沿用和弦的 TSUMUGI_PY：旧机器的 GPU venv 可能只装了和弦包，
rem 所以按同一顺序找第一个真装了 tsumugi_genres 的；显式给 TSUMUGI_GENRES_PY 就只认它。
rem auto 那趟失败（含超时）退 CPU 再试一次。
:RUN_GENRES
if defined TSUMUGI_GENRES_PY (
  if exist "%TSUMUGI_GENRES_PY%" goto :GENRES_READY
  echo   [!] 没跑题材标签（TSUMUGI_GENRES_PY=%TSUMUGI_GENRES_PY% 不存在），genres.json 本次不生成
  goto :eof
)
set "GENRES_PY="
for %%P in (
  "%TSUMUGI_PY%"
  "%REFINED_ROOT%\tsumugi-venv\Scripts\python.exe"
  "%USERPROFILE%\sheetref\tsumugi-gpu\Scripts\python.exe"
  "%REFINED_PY%"
  "%USERPROFILE%\miniconda3\envs\tsumugi\python.exe"
  "%USERPROFILE%\anaconda3\envs\tsumugi\python.exe"
) do (
  if not defined GENRES_PY if exist "%%~P" (
    "%%~P" -c "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec('tsumugi_genres') else 1)" >nul 2>&1
    if not errorlevel 1 set "GENRES_PY=%%~P"
  )
)
if not defined GENRES_PY (
  echo   [!] 没找到装了 Tsumugi-Genres 的解释器，genres.json 本次不生成
  echo       安装："%TSUMUGI_PY%" -m pip install --no-deps "git+https://github.com/anime-song/Tsumugi-Genres@v0.2.0"
  goto :eof
)
set "TSUMUGI_GENRES_PY=%GENRES_PY%"
:GENRES_READY
echo   题材标签由 Tsumugi-Genres 供给（设备 auto）…
"%TSUMUGI_GENRES_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\genres_tsumugi.py',r'%R_MODEL_IN%','--out',r'%R_OUT%','--device','auto','--top','5','--model',r'%TSUMUGI_GENRES_MODEL%'],timeout=900).returncode)"
if not errorlevel 1 goto :eof
echo   [!] auto（GPU）那趟没跑成，退 CPU 再试一次…
"%TSUMUGI_GENRES_PY%" -c "import subprocess,sys; sys.exit(subprocess.run([sys.executable,r'%TOOLS%audio\genres_tsumugi.py',r'%R_MODEL_IN%','--out',r'%R_OUT%','--device','cpu','--top','5','--model',r'%TSUMUGI_GENRES_MODEL%'],timeout=1800).returncode)"
if not errorlevel 1 goto :eof
echo   [!] Tsumugi 题材没跑成，genres.json 本次不生成
goto :eof

:ASK_JIANPU_OPTIONS
set "OPT_ALL="
set "OPT_OCT="
set "OPT_STAFF="
set "OPT_DEDUPE="
set "J_ALL=0"
set "J_STAFF=0"
set "J_DEDUPE=0"
set "J_NOTATION=both"
set "J_OCTAVE=auto"
rem CLI 开关优先（网页队列传入）；覆盖了的项目跳过提问
if defined ALL_CLI set "J_ALL=1"
if defined OCT_CLI set "J_OCTAVE=%OCT_CLI%"
if defined STAFF_CLI set "J_STAFF=1"
if defined MELODY_CLI set "MELODY_ONLY=1"
if defined CHORDS_CLI set "MELODY_ONLY=0"
if "%DO_JIANPU%"=="1" (
  if not defined ALL_CLI set /p "OPT_ALL=     多声部：stem 双声部出两行，普通转写合并成完整旋律？ [y/N] "
  if /i "!OPT_ALL!"=="y" set "J_ALL=1"
  if not defined OCT_CLI set /p "OPT_OCT=     谱面八度 [auto/0/-1/1]（回车＝auto 自动判断）："
  if not "!OPT_OCT!"=="" set "J_OCTAVE=!OPT_OCT!"
  if not defined STAFF_CLI set /p "OPT_STAFF=     顺便排五线谱（五线谱\staff_00N.png + staff.pdf）？ [y/N] "
  if /i "!OPT_STAFF!"=="y" set "J_STAFF=1"
  set /p "OPT_DEDUPE=     删掉与前一节完全相同的相邻小节？ [y/N] "
  if /i "!OPT_DEDUPE!"=="y" set "J_DEDUPE=1"
)
goto :eof

rem 排简谱：可选参数 %1 = 原始音频（做音频核对）
:RUN_JIANPU
if "!NODE_OK!"=="0" (
  echo   [X] 跳过简谱：没有 Node。
  goto :eof
)
set "J_AUDIO=%~1"
set "JENTRY=%PLUGIN%\dist\cli.mjs"
if not exist "%JENTRY%" set "JENTRY=%PLUGIN%\src\cli.ts"
if not exist "%JENTRY%" (
  echo   [X] 跳过简谱：插件不存在 %PLUGIN%
  goto :eof
)
rem PNG/PDF 与五线谱渲染走 PATH 上的 Python（需 playwright；缺了自动降级 jp/svg）
set "ENVPY=python"
set "JARGS="
if "%J_ALL%"=="1" set "JARGS=!JARGS! --all-voices"
rem CLI 默认也不标和弦：要和弦必须显式传 --chords，不能靠省略旗标
if "%MELODY_ONLY%"=="1" set "JARGS=!JARGS! --no-chords"
if not "%MELODY_ONLY%"=="1" set "JARGS=!JARGS! --chords"
if "%J_DEDUPE%"=="1" set "JARGS=!JARGS! --dedupe-adjacent-bars"
if "%JE_FROM_LAB%"=="1" set "JARGS=!JARGS! --je-from-lab"
set "JAUDIO="
if defined J_AUDIO if exist "%J_AUDIO%" set JAUDIO=--audio "!J_AUDIO!" --audio-check
if "%J_STAFF%"=="1" ( set "JFMT=jp,svg,png,pdf,je,staff" ) else ( set "JFMT=jp,svg,png,pdf,je" )
echo.
echo   ==== 排简谱（记谱=%J_NOTATION% 八度=%J_OCTAVE%）====
node "%JENTRY%" "%OUTDIR%" -o "%OUTDIR%" -f !JFMT! --notation %J_NOTATION% --octave-shift %J_OCTAVE% --python "%ENVPY%" !JARGS! !JAUDIO!
if errorlevel 1 (
  echo.
  echo   [!] 完整导出失败，降级为只出 .jp 与 .svg …
  node "%JENTRY%" "%OUTDIR%" -o "%OUTDIR%" -f jp,svg --notation %J_NOTATION% --octave-shift %J_OCTAVE% --python "%ENVPY%" !JARGS! !JAUDIO!
  if errorlevel 1 (
    echo   [!] 简谱生成失败。转写产物不受影响。
    echo       PNG/PDF 需要 PATH 上的 Python 带 playwright（本次用：%ENVPY%）
    goto :eof
  )
)
echo.
echo   简谱已生成：
if exist "%OUTDIR%\固定调简谱" echo     固定调简谱\   ^(1=C^)
if exist "%OUTDIR%\首调简谱"   echo     首调简谱\     ^(1=主音^)
if exist "%OUTDIR%\五线谱"     echo     五线谱\       ^(staff^)
echo     本地编辑试听：打开简谱工坊（score-browser），编辑视图直接改谱
echo     在线编辑器备选：https://madderscientist.github.io/jpFun/playground/
start "" "%OUTDIR%"
goto :eof

:TAIL
echo.
if defined CLI_EXIT goto :END
pause
goto :MAIN

:END
endlocal
exit /b 0
