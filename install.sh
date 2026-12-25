#!/usr/bin/env bash
# =============================================================================
#  简谱工坊 安装 / 环境检查（Linux）
#
#  设计原则（E5）：安装器只做用户显式要求的事，不猜目录、不擅自管用户的运行时。
#  「网页依赖」与「转写运行时」是两条独立路径，任何一条都不会隐含触发另一条。
#
#  用法：
#    ./install.sh                    仓库内默认：检查公共依赖 + 补齐网页依赖 + 只检测运行时
#    ./install.sh --web-deps-only    只装网页依赖（sheet2jp 的 npm/jpfun）
#    ./install.sh --runtime [--cpu|--cuda]
#                                    显式供给转写运行时（复用已有解释器优先；缺才建 venv）
#    ./install.sh --managed-ai-root [--cpu|--cuda]
#                                    旧一键托管布局：clone/更新代码 + 网页依赖 + 托管运行时
#                                    （等于把本文件拷到空目录运行的旧行为）
#    ./install.sh --print-paths      只打印解析出的路径与将要做的事，不执行任何命令
#
#  --cpu / --cuda 只影响「显式供给运行时」，单独给出不会触发任何安装。
#  环境变量覆盖（优先级见 docs/portability-config.md）：
#    SHEET2JP_AI_ROOT    旧聚合根（显式给出才启用；不再从仓库父目录推导）
#    JIANPU_DATA_HOME    新统一数据根（产物根）
#    SHEETSAGE2_OUT_ROOT 旧窄语义产物根（优先于 JIANPU_DATA_HOME）
#    JIANPU_RUNTIME_HOME 托管运行时目录（默认 $XDG_DATA_HOME/jianpu-craft/runtime）
#    REFINED_PKG / REFINED_PY / REFINED_MODEL / TSUMUGI_PY / TSUMUGI_GENRES_PY / TIFA_PY
#    PIANO2JP_PY / PIANO2JP_PM2S_REPO 纯钢琴双手谱解释器与 PM2S 仓库（也可用安装参数）
#    TORCH_INDEX         torch 轮子源
#
#  不做的事：不自动下载模型、不自动升级已有 torch、不覆盖已有解释器、不自动迁移旧数据、
#  不自动提交或推送。代码更新只在 --managed-ai-root 下按旧流程 git clone/pull。
# =============================================================================
set -uo pipefail

SELF="$(readlink -f "${BASH_SOURCE[0]}")"
HERE="$(dirname "$SELF")"

say()  { printf '%s\n' "$*"; }
warn() { printf '[!] %s\n' "$*" >&2; }
die()  { printf '[X] %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
用法: install.sh [模式] [--cpu|--cuda]

模式（同一时刻只能选一个，默认＝仓库内检查）：
  （无）              检查公共依赖 + 缺则补网页依赖 + 只检测转写运行时，不改任何环境
  --web-deps-only    只装网页依赖（sheet2jp 的 npm/jpfun），不碰 Python 运行时
  --runtime          显式供给转写运行时：复用已有解释器优先，缺才建 venv
  --managed-ai-root  旧一键托管布局：clone/更新代码 + 网页依赖 + 托管运行时
  --print-paths      只打印解析出的路径和计划动作，不执行命令

  --cpu / --cuda     只影响 --runtime / --managed-ai-root；单独给不会触发安装
  TORCH_INDEX        覆盖 torch 轮子源
  --piano2jp-py PY   纯钢琴双手谱解释器（已装 transkun 的 Python），写入设置文件
  --piano2jp-pm2s DIR 纯钢琴 PM2S 仓库（含 pm2s/ 目录），写入设置文件
EOF
}

# ------------------------------------------------------------ 参数与模式 ----
MODE=""                  # "" | detect | web | runtime | managed | paths
TORCH_MODE="ask"         # ask | yes | no
PIANO_PY_OPT=""
PIANO_PM2S_OPT=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --web-deps-only)   MODE="web" ;;
    --runtime)         MODE="runtime" ;;
    --managed-ai-root) MODE="managed" ;;
    --print-paths)     MODE="paths" ;;
    --cuda)            TORCH_MODE="yes" ;;
    --cpu)             TORCH_MODE="no" ;;
    --piano2jp-py)
      [ "$#" -ge 2 ] && [ -n "$2" ] || die "--piano2jp-py 需要一个解释器路径"
      PIANO_PY_OPT="$2"; shift ;;
    --piano2jp-py=*) PIANO_PY_OPT="${1#*=}"; [ -n "$PIANO_PY_OPT" ] || die "--piano2jp-py 需要一个解释器路径" ;;
    --piano2jp-pm2s)
      [ "$#" -ge 2 ] && [ -n "$2" ] || die "--piano2jp-pm2s 需要一个 PM2S 仓库目录"
      PIANO_PM2S_OPT="$2"; shift ;;
    --piano2jp-pm2s=*) PIANO_PM2S_OPT="${1#*=}"; [ -n "$PIANO_PM2S_OPT" ] || die "--piano2jp-pm2s 需要一个 PM2S 仓库目录" ;;
    -h|--help)         usage; exit 0 ;;
    *) warn "未知参数：$1（见 --help）" ;;
  esac
  shift
done

# ---------------------------------------------------------------- 位置 ----
# 两种放法：仓库内（tools/jianpu-craft）或拷到空安装根（旧一键托管）。
REPO_CHECKOUT=0
if [ -f "$HERE/score-browser/server.py" ]; then
  REPO_CHECKOUT=1
  TOOLS_DIR="$HERE"
  # 机器本地覆盖（不入库）：与 start-score-browser.sh / start-sheetsage2.sh 共用同一份。
  # 模板 score-browser/local-env.sh.example；用 ${VAR:-默认} 写法，外部已设的值优先。
  if [ -f "$TOOLS_DIR/score-browser/local-env.sh" ]; then
    # shellcheck disable=SC1091
    . "$TOOLS_DIR/score-browser/local-env.sh"
  fi
else
  TOOLS_DIR="$HERE"
fi

# 旧聚合根：只来自显式 SHEET2JP_AI_ROOT，或可识别的旧 <AI>/tools/jianpu-craft 布局。
# 任意目录 clone 出来的仓库不再把父目录当作 AI 根。
AI_ROOT=""
if [ -n "${SHEET2JP_AI_ROOT:-}" ]; then
  AI_ROOT="$SHEET2JP_AI_ROOT"
elif [ "$REPO_CHECKOUT" = 1 ] && [ "$(basename "$TOOLS_DIR")" = "jianpu-craft" ] \
     && [ "$(basename "$(dirname "$TOOLS_DIR")")" = "tools" ]; then
  _ai_candidate="$(dirname "$(dirname "$TOOLS_DIR")")"
  if [ -d "$_ai_candidate/models/audio/sheetsage2-refined" ] \
     || [ -d "$_ai_candidate/outputs/audio/sheetsage2" ] \
     || [ -d "$_ai_candidate/vendor/TIFA" ]; then
    AI_ROOT="$_ai_candidate"
  fi
  unset _ai_candidate
fi

# 空根托管：只有这种模式才在 $HERE 下自建 tools/jianpu-craft
if [ "$REPO_CHECKOUT" = 0 ]; then
  AI_ROOT="${SHEET2JP_AI_ROOT:-$HERE}"
  TOOLS_DIR="$AI_ROOT/tools/jianpu-craft"
fi

# 模式默认值：仓库内＝检查；空根＝旧托管安装
if [ -z "$MODE" ]; then
  if [ "$REPO_CHECKOUT" = 1 ]; then MODE="detect"; else MODE="managed"; fi
fi

# ---- 各类根（与 start-sheetsage2.sh / paths_config 同一套优先级）----
# 产物根：SHEETSAGE2_OUT_ROOT > JIANPU_DATA_HOME > 旧聚合 <AI>/outputs/audio/sheetsage2 > OS 用户数据目录
# （与 server / start-sheetsage2.sh 同一个根；想把产物留在项目里就显式 JIANPU_DATA_HOME=<repo>/outputs）
if [ -n "${SHEETSAGE2_OUT_ROOT:-}" ]; then
  DATA_ROOT="$SHEETSAGE2_OUT_ROOT"; DATA_SRC="SHEETSAGE2_OUT_ROOT"
elif [ -n "${JIANPU_DATA_HOME:-}" ]; then
  DATA_ROOT="$JIANPU_DATA_HOME";     DATA_SRC="JIANPU_DATA_HOME"
elif [ -n "$AI_ROOT" ]; then
  DATA_ROOT="$AI_ROOT/outputs/audio/sheetsage2"; DATA_SRC="旧聚合根 outputs/"
else
  DATA_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/jianpu-craft"; DATA_SRC="OS 用户数据目录"
fi

# 托管运行时目录：显式 JIANPU_RUNTIME_HOME > Linux XDG 数据目录；旧聚合布局仍用 <AI>/models/...
RUNTIME_HOME="${JIANPU_RUNTIME_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/jianpu-craft/runtime}"

if [ -n "$AI_ROOT" ]; then
  REFINED_ROOT="${REFINED_ROOT:-$AI_ROOT/models/audio/sheetsage2-refined}"
else
  REFINED_ROOT="${REFINED_ROOT:-$RUNTIME_HOME}"
fi
REFINED_PKG="${REFINED_PKG:-$REFINED_ROOT/SheetSage2-Refined}"
VENV="${VENV:-$REFINED_ROOT/venv}"
VENV_PY="$VENV/bin/python"
FOUND_REFINED_PY=""

# ---- 纯钢琴双手谱环境（可选）：设置文件 > 安装参数 > 环境变量 > 自动探测 ----
piano_src_label() {
  case "$1" in
    settings) printf '设置文件' ;;
    env)      printf '环境变量' ;;
    auto)     printf '自动探测' ;;
    *)        printf '未配置' ;;
  esac
}
if [ -n "$PIANO_PY_OPT" ] && [ ! -f "$PIANO_PY_OPT" ]; then
  die "纯钢琴双手谱 Python 解释器不存在：$PIANO_PY_OPT"
fi
if [ -n "$PIANO_PM2S_OPT" ] && [ ! -d "$PIANO_PM2S_OPT/pm2s" ]; then
  die "PM2S 仓库无效（缺少 pm2s/ 目录）：$PIANO_PM2S_OPT"
fi
_piano_py_in="${PIANO_PY_OPT:-${PIANO2JP_PY:-}}"
_piano_pm2s_in="${PIANO_PM2S_OPT:-${PIANO2JP_PM2S_REPO:-${PM2S_REPO:-}}}"
PIANO_PY_SHOW=""; PIANO_PY_SRC=""; PIANO_PM2S_SHOW=""; PIANO_PM2S_SRC=""
# 用共享解析器看设置文件 + env + 自动探测；python3 不可用或脚本尚未 clone 时退回 env 显示
if [ -f "$TOOLS_DIR/score-browser/piano2jp_config.py" ] && command -v python3 >/dev/null 2>&1; then
  _piano_desc="$(PIANO2JP_PY="$_piano_py_in" PIANO2JP_PM2S_REPO="$_piano_pm2s_in" \
    python3 "$TOOLS_DIR/score-browser/piano2jp_config.py" \
      --settings-file "$DATA_ROOT/.settings.json" --describe 2>/dev/null || true)"
  while IFS='=' read -r _k _v; do
    case "$_k" in
      py) PIANO_PY_SHOW="$_v" ;;
      py_source) PIANO_PY_SRC="$_v" ;;
      pm2s) PIANO_PM2S_SHOW="$_v" ;;
      pm2s_source) PIANO_PM2S_SRC="$_v" ;;
    esac
  done <<< "$_piano_desc"
fi
if [ -z "$PIANO_PY_SRC" ]; then
  if [ -n "$_piano_py_in" ]; then PIANO_PY_SHOW="$_piano_py_in"; PIANO_PY_SRC="env"; else PIANO_PY_SRC="unset"; fi
  if [ -n "$_piano_pm2s_in" ]; then PIANO_PM2S_SHOW="$_piano_pm2s_in"; PIANO_PM2S_SRC="env"; else PIANO_PM2S_SRC="unset"; fi
fi
# 仅环境变量（非安装参数）里的失效路径给提醒，不阻断其他安装步骤
if [ -z "$PIANO_PY_OPT" ] && [ -n "${PIANO2JP_PY:-}" ] && [ ! -f "$PIANO2JP_PY" ]; then
  warn "PIANO2JP_PY 指向的解释器不存在：$PIANO2JP_PY"
fi
if [ -z "$PIANO_PM2S_OPT" ] && [ -n "${PIANO2JP_PM2S_REPO:-${PM2S_REPO:-}}" ] && [ ! -d "${PIANO2JP_PM2S_REPO:-${PM2S_REPO:-}}/pm2s" ]; then
  warn "PIANO2JP_PM2S_REPO 指向的目录缺少 pm2s/：${PIANO2JP_PM2S_REPO:-${PM2S_REPO:-}}"
fi

# ------------------------------------------------------------ 计划打印 ----
say "简谱工坊 · 模式：$MODE（$([ "$REPO_CHECKOUT" = 1 ] && echo 仓库内 || echo 空根托管)）"
say "  tools      : $TOOLS_DIR"
say "  旧聚合根    : ${AI_ROOT:-（未识别，不猜父目录）}"
say "  产物根      : $DATA_ROOT（$DATA_SRC）"
say "  运行时目录  : $RUNTIME_HOME"
say "  Refined 代码: $REFINED_PKG"
say "  venv 目标   : $VENV"
say "  纯钢琴 Python: ${PIANO_PY_SHOW:-（未配置）}（$(piano_src_label "$PIANO_PY_SRC")）"
say "  纯钢琴 PM2S  : ${PIANO_PM2S_SHOW:-（未配置）}（$(piano_src_label "$PIANO_PM2S_SRC")）"
say

if [ "$MODE" = "paths" ]; then
  say "（--print-paths：以上为解析结果，未执行任何命令）"
  exit 0
fi

# ------------------------------------------------------------ 公共依赖 ----
need_git=0; need_py=0
case "$MODE" in
  managed) need_git=1; need_py=1 ;;
  runtime) need_py=1 ;;
esac

say "==== [1/3] 公共依赖 ===="
if command -v git >/dev/null 2>&1; then
  say "  git     : $(git --version 2>/dev/null)"
elif [ "$need_git" = 1 ]; then
  die "没有 git（托管安装要用）。
    Debian/Ubuntu: sudo apt install git   Fedora: sudo dnf install git   Arch: sudo pacman -S git"
else
  warn "没有 git（本模式不需要；托管安装才用）"
fi

PY="$(command -v python3 || true)"
if [ -z "$PY" ]; then
  if [ "$need_py" = 1 ]; then
    die "没有 python3（供给转写运行时要用）。
    Debian/Ubuntu: sudo apt install python3 python3-venv   Fedora: sudo dnf install python3"
  fi
  warn "没有 python3（只影响转写运行时；网页依赖不受影响）"
elif ! "$PY" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)'; then
  [ "$need_py" = 1 ] && die "需要 Python ≥ 3.10，当前是 $("$PY" -V 2>&1)"
  warn "Python 版本低于 3.10（$("$PY" -V 2>&1)）：只影响转写运行时"
else
  say "  Python  : $("$PY" -V 2>&1)"
fi

if command -v node >/dev/null 2>&1; then
  node_v="$(node -p 'process.versions.node' 2>/dev/null)"
  node_major="${node_v%%.*}"
  if [ "${node_major:-0}" -ge 18 ]; then say "  Node    : v$node_v"
  else warn "Node v$node_v 太旧（简谱排版要 ≥18）：https://nodejs.org/ 或 nvm"; fi
else
  warn "没有 node（简谱排版要 Node ≥18）：https://nodejs.org/ 或 nvm"
fi
command -v ffmpeg >/dev/null 2>&1 \
  || warn "没有 ffmpeg（m4a/aac/wma 转写前要转 wav；wav/mp3 不受影响）"
say

# ------------------------------------------------------------ 网页依赖 ----
ensure_web_deps() {
  say "==== 网页依赖（sheet2jp/npm）===="
  if ! command -v npm >/dev/null 2>&1; then
    warn "没有 npm：装好 Node 后重开终端，或到 $TOOLS_DIR/sheet2jp 手动 npm install"
    return 0
  fi
  if [ -f "$TOOLS_DIR/sheet2jp/node_modules/jpfun/dist/index.js" ]; then
    say "  jpfun 已在，跳过"
    return 0
  fi
  ( cd "$TOOLS_DIR/sheet2jp" && npm install --no-audit --no-fund ) \
    || warn "npm install 没成功；可换镜像重试：npm install --registry=https://registry.npmmirror.com"
}

# -------------------------------------------------------- 运行时发现 ----
conda_py() {
  local name="$1" base
  if [ -n "${CONDA_PREFIX:-}" ] && [ "$(basename "$CONDA_PREFIX")" = "$name" ] \
     && [ -x "$CONDA_PREFIX/bin/python" ]; then
    printf '%s' "$CONDA_PREFIX/bin/python"; return 0
  fi
  for base in "$HOME/miniconda3" "$HOME/anaconda3" "$HOME/miniforge3" /opt/conda; do
    [ -x "$base/envs/$name/bin/python" ] && { printf '%s' "$base/envs/$name/bin/python"; return 0; }
  done
  return 1
}

# 只读发现：不创建、不改动任何环境；结果写进 FOUND_REFINED_PY（空＝没找到）
discover_runtime() {
  FOUND_REFINED_PY=""
  say "==== 转写运行时（只读检测）===="
  if [ -n "${REFINED_PY:-}" ] && [ -x "$REFINED_PY" ]; then
    say "  REFINED_PY  : $REFINED_PY"; FOUND_REFINED_PY="$REFINED_PY"
  elif [ -x "$VENV_PY" ]; then
    say "  安装根 venv  : $VENV_PY"; FOUND_REFINED_PY="$VENV_PY"
  elif _c="$(conda_py "${REFINED_ENV:-sheetsage2}")"; then
    say "  conda 环境  : $_c"; FOUND_REFINED_PY="$_c"
  fi
  for v in TSUMUGI_PY TSUMUGI_GENRES_PY TIFA_PY REFINED_GPU_PY; do
    p="${!v:-}"
    [ -n "$p" ] && [ -x "$p" ] && say "  $v : $p"
  done
  for name in sheetsage2 sheetsage2-gpu tsumugi tifa; do
    if c="$(conda_py "$name")"; then say "  conda 环境  : $name（$c）"; fi
  done
  if [ -z "$FOUND_REFINED_PY" ]; then
    say "  未发现可用解释器：需要时用 --runtime 显式供给（不会自动建）"
  fi
  say
}

verify_torch() {
  "$1" -c 'import torch; print(torch.__version__, "(cuda)" if torch.version.cuda else "(cpu)")' 2>/dev/null
}

install_torch() {
  local py="$1"
  # Tsumugi-Chords 0.2.0 仍依赖公开的 torch.jit.script；torch 2.16 已移除该入口。
  # 固定到已验证兼容的 2.14.1 / torchaudio 2.11.0（CPU 与 cu126 源均有）。
  if [ "$TORCH_MODE" = "yes" ]; then
    if [ -n "${TORCH_INDEX:-}" ]; then
      "$py" -m pip install torch==2.14.1 torchaudio==2.11.0 --index-url "$TORCH_INDEX"
    else
      "$py" -m pip install torch==2.14.1 torchaudio==2.11.0
    fi
  else
    "$py" -m pip install torch==2.14.1 torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cpu
  fi
}

# 显式供给：已有解释器一律复用（不覆盖、不换 torch）；没有才在新位置建 venv
provision_runtime() {
  say "==== 转写运行时（显式供给）===="
  local py=""
  if [ -n "${REFINED_PY:-}" ] && [ -x "$REFINED_PY" ]; then
    py="$REFINED_PY"; say "  复用 REFINED_PY：$py（不安装、不换 torch）"
  elif [ -x "$VENV_PY" ]; then
    py="$VENV_PY"; say "  复用已有 venv：$py（不安装、不换 torch）"
  elif c="$(conda_py "${REFINED_ENV:-sheetsage2}")"; then
    py="$c"; say "  复用 conda 环境 ${REFINED_ENV:-sheetsage2}：$py（不安装、不换 torch）"
  fi

  if [ -n "$py" ]; then
    local tv; tv="$(verify_torch "$py")"
    if [ -n "$tv" ]; then
      say "  torch       : $tv"
      if [ "$TORCH_MODE" = "yes" ] \
         && ! "$py" -c 'import sys,torch; sys.exit(0 if torch.cuda.is_available() else 1)' >/dev/null 2>&1; then
        warn "给了 --cuda，但这个解释器当前用不了 CUDA；按约定不重装（换 REFINED_PY 或换一个 venv）"
      fi
    else
      warn "这个解释器里没有可用的 torch：按约定不擅自装进别人的环境；请换 REFINED_PY 或删掉该 venv 后重跑"
    fi
    return 0
  fi

  [ -n "$PY" ] || die "没有 python3，无法创建 venv"
  say "  未发现现成解释器，建 venv：$VENV"
  "$PY" -m venv "$VENV" || die "建 venv 失败。Debian/Ubuntu 先装：sudo apt install python3-venv"
  "$VENV_PY" -m pip install --upgrade pip >/dev/null 2>&1 || true
  say "  装 torch/torchaudio（$([ "$TORCH_MODE" = yes ] && echo 'CUDA 轮子，约 3GB' || echo 'CPU 轮子，约 300MB')）…"
  install_torch "$VENV_PY" || die "装 torch 失败：检查网络或 TORCH_INDEX"
  "$VENV_PY" -m pip install soundfile safetensors huggingface_hub \
    || die "装 soundfile/safetensors/huggingface_hub 失败（检查网络）"

  # Tsumugi：--no-deps 必须留着，否则会从 git 重装 Refined 和 torch
  if ! "$VENV_PY" -c "import tsumugi_chords" >/dev/null 2>&1; then
    if "$VENV_PY" -m pip install --no-deps \
         "git+https://github.com/anime-song/Tsumugi-Chords@v0.2.0" \
       && "$VENV_PY" -m pip install scipy numba mir_eval hf_xet; then
      say "  Tsumugi-Chords 已装好"
    else
      warn "Tsumugi-Chords 没装上（多为网络）；不影响转写，和弦用 Refined 那份"
    fi
  fi
  if ! "$VENV_PY" -c "import tsumugi_genres" >/dev/null 2>&1; then
    "$VENV_PY" -m pip install --no-deps \
      "git+https://github.com/anime-song/Tsumugi-Genres@v0.2.0" \
      || warn "Tsumugi-Genres 没装上（多为网络）；genres.json 本次不生成"
  fi
  say
}

# ------------------------------------------------------------ 托管安装 ----
clone_or_pull() {
  local dir="$1" url="$2" marker="$3" label="$4"
  if [ ! -e "$dir/$marker" ]; then
    [ -d "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ] \
      && die "$label 目标目录非空且不像目标仓库：$dir"
    mkdir -p "$(dirname "$dir")"
    say "  clone $label → $dir"
    git clone "$url" "$dir" || die "clone $label 失败（检查网络/授权）"
  elif [ -d "$dir/.git" ]; then
    say "  更新 $label（git pull --ff-only）…"
    git -C "$dir" pull --ff-only || warn "$label 自动更新没成功（本地改过或没网），继续用现有代码"
  else
    say "  $label 已存在（不是 git clone），跳过更新"
  fi
}

managed_install() {
  say "==== [2/3] 代码 ===="
  clone_or_pull "$TOOLS_DIR" "https://github.com/Reisen305/jianpu-craft.git" \
    "score-browser/server.py" "简谱工坊"
  clone_or_pull "$REFINED_PKG" "https://github.com/anime-song/SheetSage2-Refined" \
    "sheetsage2_refined/__main__.py" "Refined 代码"
  say
  ensure_web_deps
  discover_runtime
  provision_runtime
}

# ---------------------------------------------------------------- 执行 ----
case "$MODE" in
  web)
    ensure_web_deps
    ;;
  detect)
    ensure_web_deps
    discover_runtime
    ;;
  runtime)
    discover_runtime
    provision_runtime
    ;;
  managed)
    managed_install
    ;;
esac

# 显式安装参数：合并写入数据根 .settings.json（设置页/doctor/server 共用）
if [ -n "$PIANO_PY_OPT" ] || [ -n "$PIANO_PM2S_OPT" ]; then
  _write_py="${PY:-}"
  if [ -z "$_write_py" ] && [ -n "$PIANO_PY_OPT" ] && [ -x "$PIANO_PY_OPT" ]; then
    _write_py="$PIANO_PY_OPT"
  fi
  _piano_helper="$TOOLS_DIR/score-browser/piano2jp_config.py"
  if [ -z "$_write_py" ] || [ ! -f "$_piano_helper" ]; then
    die "写入纯钢琴环境设置需要 Python 和 score-browser/piano2jp_config.py（当前找不到）"
  fi
  _save_args=(--settings-file "$DATA_ROOT/.settings.json" --save-settings)
  if [ -n "$PIANO_PY_OPT" ]; then _save_args+=(--py "$PIANO_PY_OPT"); fi
  if [ -n "$PIANO_PM2S_OPT" ]; then _save_args+=(--pm2s-repo "$PIANO_PM2S_OPT"); fi
  "$_write_py" "$_piano_helper" "${_save_args[@]}" >/dev/null \
    || die "写入纯钢琴环境设置失败：$DATA_ROOT/.settings.json"
  say "  纯钢琴双手谱环境已写入设置文件：$DATA_ROOT/.settings.json"
fi

say "==== 完成（$MODE）===="
say "  转写：$TOOLS_DIR/start-sheetsage2.sh <音频>"
say "  网页：$TOOLS_DIR/start-score-browser.sh（或 python3 $TOOLS_DIR/score-browser/server.py）"
if [ -z "${REFINED_PY:-}" ] && [ ! -x "$VENV_PY" ]; then
  say "  运行时：用 --runtime 供给，或在 local-env.sh 指定 REFINED_PY（已有 conda/venv 都行）"
fi
if [ "${PIANO_PY_SRC:-unset}" = "unset" ] || [ "${PIANO_PM2S_SRC:-unset}" = "unset" ]; then
  say "  纯钢琴双手谱：可选，用 --piano2jp-py / --piano2jp-pm2s 或在设置页填写，已装好 Transkun 环境再配"
fi
say "  权重：首次转写经 hf-mirror 下载到全局 HF 缓存；已有权重就设 REFINED_MODEL"
