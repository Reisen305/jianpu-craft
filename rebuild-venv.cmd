@echo off
rem cmd.exe 按字节偏移跳行解析批处理，UTF-8 无 BOM 的中文行会让偏移算错、命令碎片被当成命令执行。本文件必须存成 GBK(CP936)，编辑器里请按 GBK 打开。转码：iconv -f UTF-8 -t GBK。详见 README「Windows 脚本说明」。
chcp 936 >nul
setlocal EnableExtensions EnableDelayedExpansion
title 重建 Refined venv（整盘拷贝迁移后用）

rem ===========================================================================
rem  整盘把 AI 目录拷到别的机器（或换了盘符/路径）之后，venv 里烧录的旧绝对路径会失效——
rem  手动删掉 models\audio\sheetsage2-refined\venv，再双击本脚本重建。
rem  （权重/代码/产物都不用动）
rem  放在 AI 根目录下、或直接放在仓库目录 tools\jianpu-craft 里双击都支持：目标位置由脚本自身路径推导。
rem ===========================================================================

rem ---------- 部署位置（跟双击时的当前目录无关）----------
set "HERE=%~dp0"
set "AI_ROOT=%HERE:~0,-1%"
if exist "%HERE%score-browser\server.py" for %%I in ("%HERE%..\..") do set "AI_ROOT=%%~fI"
set "REFINED_DIR=%AI_ROOT%\models\audio\sheetsage2-refined"
echo   AI 根目录 : %AI_ROOT%
echo   重建到   : %REFINED_DIR%\venv
echo.
if not exist "%REFINED_DIR%" (
  echo   [X] 找不到 %REFINED_DIR%
  echo       请确认本脚本在 AI 根目录或 tools\jianpu-craft 下，且 models\audio\sheetsage2-refined 已存在。
  pause
  exit /b 1
)
python -V >nul 2>&1
if errorlevel 1 (
  echo   [X] python 不可用。请先装 Python 3.10+ 并勾上 Add to PATH；
  echo       若只弹出微软商店，去 设置→应用→应用执行别名 把 python.exe 关掉。
  pause
  exit /b 1
)
rem ---------- 选 torch 版本（CPU / CUDA）----------
rem 转写默认仍走 CPU（NVIDIA 上未实测，长曲/小显存可能 OOM）；和弦换源会自动用 GPU。
set "USE_CUDA=0"
if /i "%~1"=="--cuda" set "USE_CUDA=1"
if /i "%~1"=="--cuda" goto :TORCH_PICKED
if /i "%~1"=="--cpu" goto :TORCH_PICKED
where nvidia-smi >nul 2>&1
if errorlevel 1 goto :TORCH_PICKED
nvidia-smi -L >nul 2>&1
if errorlevel 1 goto :TORCH_PICKED
echo   检测到 NVIDIA 显卡。装 CUDA 版 torch 吗？（转写默认仍走 CPU；和弦换源会自动用 GPU）
set "ANS_GPU="
set /p "ANS_GPU=  [Y/n] "
if /i "!ANS_GPU!"=="n" goto :TORCH_PICKED
set "USE_CUDA=1"
:TORCH_PICKED
if "!USE_CUDA!"=="1" (
  set "TORCH_KIND=CUDA"
  set "TORCH_INDEX_URL=https://download.pytorch.org/whl/cu126"
  if defined TORCH_INDEX set "TORCH_INDEX_URL=!TORCH_INDEX!"
) else (
  set "TORCH_KIND=CPU"
)
echo   重建 venv 并安装 torch(!TORCH_KIND!)/soundfile/safetensors/huggingface_hub/Tsumugi-Chords...
python -m venv "%REFINED_DIR%\venv"
"%REFINED_DIR%\venv\Scripts\python.exe" -m pip install --upgrade pip
rem Tsumugi-Chords 0.2.0 仍依赖公开 torch.jit.script；torch 2.16 已移除。
if "!USE_CUDA!"=="1" (
  "%REFINED_DIR%\venv\Scripts\python.exe" -m pip install torch==2.14.1 torchaudio==2.11.0 --index-url "!TORCH_INDEX_URL!"
) else (
  "%REFINED_DIR%\venv\Scripts\python.exe" -m pip install torch==2.14.1 torchaudio==2.11.0
)
"%REFINED_DIR%\venv\Scripts\python.exe" -m pip install soundfile safetensors huggingface_hub
rem 和弦换源：--no-deps 必须留着，否则上游会把 Refined 和 torch 一起从 git 重装
"%REFINED_DIR%\venv\Scripts\python.exe" -m pip install --no-deps "git+https://github.com/anime-song/Tsumugi-Chords@v0.2.0"
"%REFINED_DIR%\venv\Scripts\python.exe" -m pip install scipy numba mir_eval hf_xet
rem 题材标签：同样 --no-deps，钉 v0.2.0（上游已打 tag）
"%REFINED_DIR%\venv\Scripts\python.exe" -m pip install --no-deps "git+https://github.com/anime-song/Tsumugi-Genres@v0.2.0"
echo.
if "!USE_CUDA!"=="1" echo   提示：转写加 --device auto 才走显卡（失败自动退 CPU）；默认仍是 CPU。
echo   完成。双击 tools\jianpu-craft\score-browser\start-score-browser.cmd 开始使用。
pause
