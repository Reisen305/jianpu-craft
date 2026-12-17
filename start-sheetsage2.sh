#!/usr/bin/env bash
# =============================================================================
#  SheetSage2-Refined 启动器 —— 音乐音频 → 标注 / MIDI，并可选排 jpFun 简谱
#  （2026-10-24 精简版：base 引擎已退役，全面使用 Refined）
#
#  用法一（双击）：桌面图标启动，交互式选择音频与选项。
#  用法二（命令行）：
#        ./start-sheetsage2.sh <音频> [--output DIR]        # refined 转写 + 简谱
#        ./start-sheetsage2.sh --jianpu-only <已转写目录>    # 不重新转写，只排简谱
#
#  额外开关：
#        --no-jianpu            本次不出简谱（默认会出）
#        --jianpu-all-voices    多声部入口：真 stem 双声部（两条线显著重叠）出两行；
#                               普通转写（Vocal/Ins 互斥）自动合并成一条完整旋律
#        --jianpu-movable       只出首调简谱（默认两种都出）
#        --jianpu-fixed         只出固定调简谱
#        --jianpu-octave N      谱面整体八度（auto 自动 / 0 / -1 / 1）
#        --jianpu-dedupe        删掉与前一节音符完全相同的相邻小节
#                               （有原始音频时自动做音频核对，只删"音频里确实不重复"的那些）
#        --jianpu-audio PATH    配合 --jianpu-only 指定原始音频，便于音频核对
#        --jianpu-staff         顺便排**五线谱**（<歌曲目录>/五线谱/staff_00N.png + staff.pdf）
#        --no-key-head          key.lab 用解码器的调性，不跑 0.5.0 的调性头（默认跑：CPU 约 40 秒/首）
#        --chords               简谱标和弦，并跑 Tsumugi-Chords 换源（默认只留主旋律：
#                               不标和弦也不跑和弦模型，chord.lab 仍是 Refined 那份，
#                               但只写着 N／无和弦标记的空壳不会落盘）
#        --no-chords-tsumugi    chord.lab 用 Refined 自己的和弦，不跑 Tsumugi-Chords
#                               （给了 --chords 才跑：独立和弦模型，斜杠低音与 tension 更全，写法 Am7/G；
#                                设备 auto，有 GPU 约 10 秒/首、纯 CPU 约曲长的 26%。喂回我们
#                                已转好的 beat/downbeat/key.lab，所以不再跑一遍节拍跟踪）
#        --no-genres            不跑 Tsumugi-Genres（题材标签；默认跑：多一遍编码器前向，
#                               CPU 约 0.1× 实时）。结果写 <歌曲目录>/genres.json，网页卡片与曲谱页显示
#        --device MODE          转写设备：cpu（默认）/ auto（CUDA 可用就用）/ cuda[:N]
#                               也可用环境变量 REFINED_DEVICE。GPU 那趟失败自动退 CPU。
#                               只在 ROCm 上试过（1.0–1.1×，12GB 长曲 OOM），NVIDIA 未实测，
#                               所以默认仍是 CPU；段落头/调性头走 shared encoder（`.sh` CPU）。
#        --stems                再分 stem 出一份「真·双声部」谱：demucs 剥掉伴奏 → 人声/伴奏
#                               各转一遍 → 拼成新条目「歌名·stem双声部」（原谱不动，约 8 分钟/首）
#        --stems-device MODE    分离用哪个设备：auto（默认；本机有 sheetsage2-gpu 环境
#                               （或 STEMS_GPU_PY 指定的 GPU 解释器）且 CUDA 可用就走 GPU，46 秒）/
#                               gpu / cpu（CPU 要 5 分钟）
#                               stem 内部那两遍音符转写固定 CPU（stem_voices.py 里写死）；
#                               主转写要不要 GPU 看上面的 --device，两者互不影响
#                               和弦模型不受这条限制（它按 30 秒窗口前向，峰值 2GiB，见上）
#                               分离中间文件（.stems/，约 99MB/首）按最近使用只留 3 首，
#                               全局默认用环境变量 STEMS_CACHE_KEEP 改
#
#  Refined 位置（默认都在安装根下，环境变量可逐个覆盖）：
#        REFINED_PKG=<AI>/models/audio/sheetsage2-refined/SheetSage2-Refined   代码
#        REFINED_PY=<AI>/models/audio/sheetsage2-refined/venv/bin/python      解释器
#        REFINED_MODEL=<AI>/models/audio/sheetsage2-refined/model             本地权重（可选）
#                      权重不落安装目录时留空即可：首次转写经 hf-mirror 解析/下载到
#                      用户目录的全局 HF 缓存；旧布局 ~/sheetref/{ss2ref,model2} 与
#                      conda 环境 sheetsage2 仍会自动识别（无需改动现有机器）
#        TSUMUGI_PY=<AI>/models/audio/sheetsage2-refined/tsumugi-venv/bin/python
#                                             和弦模型的 python；没建独立 venv 就用 REFINED_PY，
#                                             旧布局的 ~/sheetref/tsumugi-gpu 与 conda 环境
#                                             tsumugi 也会自动识别
#        TSUMUGI_MODEL=anime-song/Tsumugi-Chords  和弦权重（repo id 或本地目录，含 config.json）
#        TSUMUGI_GENRES_PY / TSUMUGI_GENRES_MODEL  题材标签的解释器 / 权重；解释器不设就按顺序找
#                              第一个真装了 tsumugi_genres 的（TSUMUGI_PY → tsumugi-venv → …）
#        TSUMUGI_GENRES_ENCODER=<本地 Refined 目录>  复用本机编码器权重，不走 HF 再下一份 2.9GB
#        REFINED_DEVICE=cpu | auto | cuda      转写设备（同 --device；默认 cpu）
#
#  目录约定（E5）：
#        <repo>/                         代码（本脚本所在目录）；不猜仓库父目录
#        $XDG_DATA_HOME/jianpu-craft/    全新布局默认产物根（与网页 server 的 ROOT 同目录）
#        <AI>/outputs/audio/sheetsage2/  旧聚合布局（显式 SHEET2JP_AI_ROOT 或可识别时）
#        <AI>/models/audio/sheetsage2-refined/  旧布局的 Refined 代码 + venv
#        $XDG_DATA_HOME/jianpu-craft/runtime   全新布局的托管运行时（install.sh --runtime 装这里）
#     优先级：SHEETSAGE2_OUT_ROOT > JIANPU_DATA_HOME > 旧聚合根 > OS 用户数据目录；
#     Refined：REFINED_ROOT/REFINED_PKG/REFINED_PY > 旧聚合 > 托管运行时目录 > conda。
#     想让产物留在项目里：JIANPU_DATA_HOME="<repo>/outputs"。
#     可用 --print-paths 只打印这些解析结果后退出。
# =============================================================================
set -uo pipefail

# ---- 路径：脚本位置只决定代码目录；运行时/数据根由 local-env、显式 env、旧聚合布局或 conda 决定 ----
SELF="$(readlink -f "${BASH_SOURCE[0]}")"
TOOLS_DIR="$(dirname "$SELF")"
PLUGIN_DIR="$TOOLS_DIR/sheet2jp"
SAMPLES_DIR="$TOOLS_DIR/audio/samples"
PRINT_PATHS=0
for _a in "$@"; do [ "$_a" = "--print-paths" ] && PRINT_PATHS=1; done
unset _a

# 本机覆盖（不入库）：与 score-browser/start-score-browser.sh、install.sh 读同一份机器配置。
# 模板 score-browser/local-env.sh.example；空根一键安装阶段尚无此文件，继续用环境变量/安装参数。
# 外部/全局已定义变量优先：模板用 ${VAR:-默认} 非覆盖写法，local-env 不强行覆盖已有环境。
if [ -f "$TOOLS_DIR/score-browser/local-env.sh" ]; then
  # shellcheck disable=SC1091
  . "$TOOLS_DIR/score-browser/local-env.sh"
fi

# 旧聚合安装根：仅来自显式 SHEET2JP_AI_ROOT（env/local-env），或可识别的旧聚合布局
# （仓库位于 <AI>/tools/jianpu-craft，且 <AI> 下有 models/outputs/vendor 兄弟目录）。
# 不再从任意 dev checkout 的父目录盲目上推（如 ~/Projects/jianpu-craft 的父目录不是 AI 根）。
LEGACY_AI_ROOT=""
if [ -n "${SHEET2JP_AI_ROOT:-}" ]; then
  LEGACY_AI_ROOT="$SHEET2JP_AI_ROOT"
else
  _tools_parent="$(dirname "$TOOLS_DIR")"
  _ai_candidate="$(dirname "$_tools_parent")"
  if [ "$(basename "$TOOLS_DIR")" = "jianpu-craft" ] && [ "$(basename "$_tools_parent")" = "tools" ] \
     && { [ -d "$_ai_candidate/models/audio/sheetsage2-refined" ] \
          || [ -d "$_ai_candidate/outputs/audio/sheetsage2" ] \
          || [ -d "$_ai_candidate/vendor/TIFA" ]; }; then
    LEGACY_AI_ROOT="$_ai_candidate"
  fi
  unset _tools_parent _ai_candidate
fi
# 兼容旧变量名 AI_ROOT（下游与文档沿用）；无旧根时为空，不臆造父目录模型路径。
AI_ROOT="$LEGACY_AI_ROOT"

# 转写与简谱的统一输出根（歌曲/服务数据），优先级与 paths_config.resolve_data_root 对齐：
#   SHEETSAGE2_OUT_ROOT（精确产物根）> JIANPU_DATA_HOME（新统一数据根本身，直接作为产物根，
#   不拼 audio/sheetsage2——那层后缀只是旧 <AI> 聚合布局的产物）> 旧聚合 <AI>/outputs/audio/sheetsage2
#   > 全新无旧根的 OS 用户数据目录（Linux $XDG_DATA_HOME/jianpu-craft，与 server 的 ROOT 同一个目录）。
#   想让产物留在项目里就显式 JIANPU_DATA_HOME="<repo>/outputs"；不再默认写仓库目录。
if [ -n "${SHEETSAGE2_OUT_ROOT:-}" ]; then
  OUT_ROOT="$SHEETSAGE2_OUT_ROOT"
elif [ -n "${JIANPU_DATA_HOME:-}" ]; then
  OUT_ROOT="$JIANPU_DATA_HOME"
elif [ -n "$LEGACY_AI_ROOT" ]; then
  OUT_ROOT="$LEGACY_AI_ROOT/outputs/audio/sheetsage2"
else
  OUT_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/jianpu-craft"
fi
FALLBACK_OUT_ROOT="$HOME/SheetSage2-输出"

# 托管运行时目录（E5）：显式 JIANPU_RUNTIME_HOME > Linux XDG 数据目录。
# install.sh --runtime 把 venv 建在这里；没有旧聚合根时默认从这里找解释器。
RUNTIME_HOME="${JIANPU_RUNTIME_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/jianpu-craft/runtime}"

# ---- Refined 运行时/模型根：显式 REFINED_ROOT 或旧聚合布局；全新无旧根时用托管运行时目录 ----
if [ -z "${REFINED_ROOT:-}" ]; then
  if [ -n "$LEGACY_AI_ROOT" ]; then
    REFINED_ROOT="$LEGACY_AI_ROOT/models/audio/sheetsage2-refined"
  else
    REFINED_ROOT="$RUNTIME_HOME"
  fi
fi
REFINED_HUB="anime-song/SheetSage2-Refined"
# 直连 huggingface.co 会 502，Refined 相关操作一律走国内镜像（外部已设就以外部为准）
export HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}"
# hf-mirror 下 Xet 传输容易卡在 .incomplete；默认走普通 HTTP，显式设 0 可恢复 Xet
if [ "$HF_ENDPOINT" != "https://huggingface.co" ]; then
  export HF_HUB_DISABLE_XET="${HF_HUB_DISABLE_XET:-1}"
fi

# 旧布局的 conda 环境名（只在安装根下没有 venv 时才用）
_conda_py() {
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

if [ -z "${REFINED_PKG:-}" ]; then
  REFINED_PKG="$REFINED_ROOT/SheetSage2-Refined"
  # 本机旧的自定义布局：代码与权重分在 ~/sheetref
  if [ ! -f "$REFINED_PKG/sheetsage2_refined/__main__.py" ] \
     && [ -f "$HOME/sheetref/ss2ref/sheetsage2_refined/__main__.py" ]; then
    REFINED_PKG="$HOME/sheetref/ss2ref"
  fi
fi

if [ -z "${REFINED_PY:-}" ]; then
  REFINED_PY="$REFINED_ROOT/venv/bin/python"
  if [ ! -x "$REFINED_PY" ]; then
    REFINED_PY="$(_conda_py "${REFINED_ENV:-sheetsage2}" || command -v python3 || true)"
  fi
fi

# 只打印解析结果（E5 双平台对照 / 排障用），不加载模型、不改任何文件
if [ "$PRINT_PATHS" = 1 ]; then
  printf 'TOOLS=%s\nAI_ROOT=%s\nOUT_ROOT=%s\nREFINED_ROOT=%s\nREFINED_PKG=%s\nREFINED_PY=%s\n' \
    "$TOOLS_DIR" "${LEGACY_AI_ROOT:-（未识别）}" "$OUT_ROOT" "$REFINED_ROOT" "${REFINED_PKG:-}" "${REFINED_PY:-}"
  exit 0
fi

if [ -z "${REFINED_MODEL:-}" ]; then
  REFINED_MODEL="$REFINED_ROOT/model"
  if [ ! -f "$REFINED_MODEL/config.json" ] && [ -f "$HOME/sheetref/model2/config.json" ]; then
    REFINED_MODEL="$HOME/sheetref/model2"
  fi
  # 两处都没有就留安装根路径，check_env 再走全局 HF 缓存（不往安装目录搬权重）
fi

# 和弦换源：Tsumugi-Chords（独立和弦模型，读上面 Refined 的拍与调）。
# 默认不跑：只有 --chords（MELODY_ONLY=0）才跑，`--no-chords-tsumugi` 或 python 不可用也退回 Refined 的和弦。
# 新装的机器把它装进 Refined venv（install.sh 用 --no-deps）；本机旧布局仍优先用
# ~/sheetref/tsumugi-gpu（架在 sheetsage2-gpu 的 ROCm torch 上），因为那边能走 GPU。
CHORDS_TSUMUGI=1
TSUMUGI_MODEL="${TSUMUGI_MODEL:-anime-song/Tsumugi-Chords}"
# 没显式给 TSUMUGI_PY 才自动挑（显式指到不存在的路径＝要它别跑，别替它找另一份）
if [ -z "${TSUMUGI_PY:-}" ]; then
  for _cand in "$REFINED_ROOT/tsumugi-venv/bin/python" \
               "$HOME/sheetref/tsumugi-gpu/bin/python" \
               "$REFINED_PY"; do
    if [ -n "$_cand" ] && [ -x "$_cand" ]; then TSUMUGI_PY="$_cand"; break; fi
  done
  [ -n "${TSUMUGI_PY:-}" ] || TSUMUGI_PY="$(_conda_py tsumugi || true)"
  unset _cand
fi

# 题材标签：Tsumugi-Genres（整首歌 137 路流派分数，一首可多标签）。
# 默认跑：只多做一遍 Refined 编码器前向（CPU 约 0.1× 实时），和弦/转写都不受影响。
# 解释器不直接沿用和弦的 TSUMUGI_PY：旧机器的 GPU venv 可能只装了和弦包，
# 所以按同一顺序找第一个真装了 tsumugi_genres 的；显式给 TSUMUGI_GENRES_PY 就只认它。
GENRES_TSUMUGI=1
TSUMUGI_GENRES_MODEL="${TSUMUGI_GENRES_MODEL:-anime-song/Tsumugi-Genres}"
if [ -z "${TSUMUGI_GENRES_PY:-}" ]; then
  for _cand in "${TSUMUGI_PY:-}" \
               "$REFINED_ROOT/tsumugi-venv/bin/python" \
               "$HOME/sheetref/tsumugi-gpu/bin/python" \
               "${REFINED_PY:-}" \
               "$(_conda_py tsumugi || true)"; do
    [ -n "$_cand" ] && [ -x "$_cand" ] || continue
    if "$_cand" -c 'import importlib.util,sys; sys.exit(0 if importlib.util.find_spec("tsumugi_genres") else 1)' \
         >/dev/null 2>&1; then
      TSUMUGI_GENRES_PY="$_cand"; break
    fi
  done
  unset _cand
fi

# 转写完成后顺便排简谱（jpFun 插件 sheet2jp）；--no-jianpu 可关闭
JIANPU=1
# 简谱多声部入口（--jianpu-all-voices）：真 stem 双声部出两行，普通转写自动合并成完整旋律
JIANPU_ALL_VOICES=0
# 简谱之外再排一份五线谱；--jianpu-staff 打开
JIANPU_STAFF=0
# 简谱记谱方式：both 两种都出（默认）/ fixed 只出固定调 / movable 只出首调
JIANPU_NOTATION="both"
# 谱面八度：auto 自动（中位音高 ≥ C5 时下移一个八度），也可用 --jianpu-octave N 强制
JIANPU_OCTAVE="auto"
# 删掉与前一节音符完全相同的相邻小节（转写碎音造成的重复）；默认关
JIANPU_DEDUPE=0
# 有原始音频时默认做音频核对（只报告，不删小节）
JIANPU_AUDIO_CHECK=1
# 简谱前用 SheetSage2-Refined 的 beat-v7u bar head（HeadBeats/bar_tracker）重切干净的拍网格+逐小节拍号
# （--refresh-grid：覆盖 beat.lab/downbeat.lab/meter.lab；真实变拍 5/4·5/8·4/8… 保留；原文件先备份 *.orig；失败自动回退；JIANPU_REFINED_METER=0 关）
JIANPU_REFINED_METER="${JIANPU_REFINED_METER:-0}"   # 默认关；实测《遥か彼方》改善但《CANOE》等极多变拍歌会更差，按曲 opt-in（=1）
AUDIO_HINT=""
# 「只保留主旋律、不要和弦」：默认开——简谱不标和弦，也不跑 Tsumugi 和弦模型
# （Refined 那份 chord.lab 会丢掉 N／无和弦段，整首都没和弦时干脆不生成；
#  事后想标和弦就在网页里打开 🎹 开关现场补跑，或用 --chords 重排）
MELODY_ONLY=1
# 分 stem 再出「真·双声部」谱（模型本身单声部，整曲混音里两条线永远不同发声）；默认关
STEMS=0
# 分离用哪张卡：auto＝有 sheetsage2-gpu 环境且 GPU 可用就用，否则 CPU
STEMS_DEVICE="auto"
# key.lab 默认用 0.5.0 的调性头（免解码器，CPU 约 40 秒/首）：转调更细，上游指标
# 转调 F 0.646→0.735；跑失败会自动回退解码器那份，不会挡住转写
KEYHEAD=1
# 转写设备：cpu（默认）/ auto（torch 报 CUDA 可用才用 cuda）/ cuda[:N]
# 默认 CPU：ROCm 实测收益小且 12GB 长曲 OOM；NVIDIA 属可选加速，本项目尚未实测
REFINED_DEVICE="${REFINED_DEVICE:-cpu}"

INTERACTIVE=0
[ -t 0 ] && INTERACTIVE=1
# 强制交互流程（调试 / 自动化测试）：SHEETSAGE2_FORCE_INTERACTIVE=1
[ "${SHEETSAGE2_FORCE_INTERACTIVE:-0}" = "1" ] && INTERACTIVE=1

# ---------------------------------------------------------------- 小工具 ----
pause() {
  [ "$INTERACTIVE" = 1 ] || return 0
  echo
  read -r -p "按回车键关闭窗口 …" _ || true
}

die() {
  echo
  echo "❌ $*" >&2
  pause
  exit 1
}

# 清理拖拽/复制进来的路径：去引号、去 file:// 前缀、去空格转义
clean_path() {
  local p="$1"
  p="${p%$'\r'}"
  p="$(printf '%s' "$p" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  p="${p#file://}"
  p="${p#\'}"; p="${p%\'}"
  p="${p#\"}"; p="${p%\"}"
  p="${p//\\ / }"        # "a\ b.wav" -> "a b.wav"
  printf '%s' "$p"
}

# 目录名安全化：NTFS 里 : 是备用数据流分隔符，? * | " < > 与结尾空格/点号
# Windows 都无法正常访问，统一替换成下划线
safe_name() {
  local n="$1"
  n="$(printf '%s' "$n" | tr ':?*|"<>' '_')"
  n="${n//\\/_}"
  n="$(printf '%s' "$n" | sed -e 's/[[:space:].]*$//' -e 's/^[[:space:]]*//')"
  [ -n "$n" ] || n="untitled"
  printf '%s' "$n"
}

writable() {
  local d="$1"
  mkdir -p "$d" 2>/dev/null || return 1
  local t="$d/.wtest.$$"
  ( : >"$t" ) 2>/dev/null || return 1
  rm -f "$t" 2>/dev/null
  return 0
}

banner() {
  cat <<'EOF'

  ╔═══════════════════════════════════════════════════════╗
  ║   简谱工坊 · 音频转乐谱（标注 / 简谱）                ║
  ║   SheetSage2-Refined · 拍点/小节/和弦精修 · 本地推理  ║
  ╚═══════════════════════════════════════════════════════╝
EOF
}

# ------------------------------------------------------------- 环境检查 ----
check_env() {
  echo "[1/3] 检查运行环境 …"
  [ -f "$REFINED_PKG/sheetsage2_refined/__main__.py" ] \
    || die "缺少 Refined 代码：$REFINED_PKG（跑 install.sh，或用 REFINED_PKG 指向已有克隆）"
  [ -x "$REFINED_PY" ] \
    || die "缺少 Refined Python 环境：$REFINED_PY（跑 install.sh，或用 REFINED_PY 指向已有解释器）"

  # 权重优先用本地目录；没有就交给全局 HF 缓存（命中则瞬时，首次约 2.9GB）
  if [ ! -f "$REFINED_MODEL/config.json" ]; then
    echo "      解析 Refined 权重（HF 缓存命中则瞬时；首次约 2.9GB，走 $HF_ENDPOINT）…"
    local resolved
    resolved="$("$REFINED_PY" -c \
      'from huggingface_hub import snapshot_download; print(snapshot_download("anime-song/SheetSage2-Refined"))' \
      2>/dev/null | tail -1)" || true
    if [ -n "$resolved" ] && [ -f "$resolved/config.json" ]; then
      REFINED_MODEL="$resolved"
    fi
  fi
  [ -f "$REFINED_MODEL/config.json" ] \
    || die "缺少 Refined 权重：$REFINED_MODEL（可用 REFINED_MODEL 指向本地权重，或确认能连 $HF_ENDPOINT）"

  "$REFINED_PY" -c "import torch, torchaudio, soundfile, safetensors, huggingface_hub" \
    >/dev/null 2>&1 \
    || die "Refined venv 缺依赖（torch/torchaudio/soundfile/safetensors/huggingface_hub）：$REFINED_PY
       修复：跑 $TOOLS_DIR/install.sh，或在该 Python 里 pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu"
  echo "      Refined OK：$REFINED_MODEL"
  echo "      Python OK：$("$REFINED_PY" -V 2>&1)  ($REFINED_PY)"
  local cuda_info
  cuda_info="$("$REFINED_PY" -c '
import torch
print(torch.__version__ + "；CUDA " + ("可用：" + torch.cuda.get_device_name(0) if torch.cuda.is_available() else "不可用"))' \
    2>/dev/null)" || cuda_info=""
  [ -n "$cuda_info" ] && echo "      torch OK：$cuda_info（转写设备 $REFINED_DEVICE）"
}

# 解析转写设备：auto 探测 torch 是否报 CUDA 可用；cuda[:N] 原样交给上游；
# 其余一律按 cpu。运行期失败（显存不足等）由 run_refined 退 CPU 重试，这里只判「有没有」。
resolve_refined_device() {
  case "$REFINED_DEVICE" in
    cpu)  printf '%s' cpu ;;
    auto)
      if "$REFINED_PY" -c 'import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)' \
           >/dev/null 2>&1; then
        printf '%s' cuda
      else
        printf '%s' cpu
      fi ;;
    cuda|cuda:*) printf '%s' "$REFINED_DEVICE" ;;
    *) echo "   ⚠️  转写设备取值应为 cpu/auto/cuda[:N]，按 cpu 处理：$REFINED_DEVICE" >&2
       printf '%s' cpu ;;
  esac
}

# PNG/PDF 与五线谱渲染要 playwright：显式 JIANPU_PY → Refined 的 Python →
# 当前 PATH 上带 playwright 的那份；都没有就交给 Refined 解释器（cli 会自动降级 jp/svg）
find_jianpu_python() {
  local c
  for c in "${JIANPU_PY:-}" "$REFINED_PY" \
           "$(command -v python3 2>/dev/null || true)" \
           "$(command -v python 2>/dev/null || true)"; do
    [ -n "$c" ] && [ -x "$c" ] || continue
    "$c" -c "import playwright" >/dev/null 2>&1 && { printf '%s' "$c"; return 0; }
  done
  if [ -n "${REFINED_PY:-}" ] && [ -x "$REFINED_PY" ]; then
    printf '%s' "$REFINED_PY"
  else
    printf '%s' "python3"
  fi
}

# 选择结果输出目录（优先 AI/outputs/audio/sheetsage2，不可写时回退用户目录）
pick_out_root() {
  if writable "$OUT_ROOT"; then
    printf '%s' "$OUT_ROOT"
  elif writable "$FALLBACK_OUT_ROOT"; then
    printf '%s' "$FALLBACK_OUT_ROOT"
  else
    printf '%s' "$HOME/SheetSage2-输出"
  fi
}

# 插件入口：优先用打包好的 dist/cli.mjs（任何 Node ≥18 都能跑），
# 没有 bundle 时才退回原生 TypeScript（需要 Node ≥ 22.18 的类型剥离）。
plugin_entry() {
  if [ -f "$PLUGIN_DIR/dist/cli.mjs" ]; then printf '%s' "$PLUGIN_DIR/dist/cli.mjs"; return 0; fi
  printf '%s' "$PLUGIN_DIR/src/cli.ts"
}
node_min_ok() {
  local bin="$1" need_major="$2" need_minor="$3"
  [ -n "$bin" ] && [ -x "$bin" ] || return 1
  local v major minor
  v="$("$bin" -p 'process.versions.node' 2>/dev/null)" || return 1
  major="${v%%.*}"
  minor="${v#*.}"; minor="${minor%%.*}"
  [ "$major" -gt "$need_major" ] && return 0
  [ "$major" -eq "$need_major" ] && [ "$minor" -ge "$need_minor" ] && return 0
  return 1
}
node_version_ok() {
  local bin="$1"
  if [ -f "$PLUGIN_DIR/dist/cli.mjs" ]; then
    node_min_ok "$bin" 18 0
  else
    node_min_ok "$bin" 22 18
  fi
}

# 定位一个「够新」的 node：优先 nvm 装的高版本，再退到 PATH 与系统路径
find_node() {
  local cand
  for cand in $(ls -1d "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -Vr); do
    node_version_ok "$cand" && { printf '%s' "$cand"; return 0; }
  done
  cand="$(command -v node 2>/dev/null || true)"
  node_version_ok "$cand" && { printf '%s' "$cand"; return 0; }
  for cand in /usr/local/bin/node /usr/bin/node; do
    node_version_ok "$cand" && { printf '%s' "$cand"; return 0; }
  done
  return 1
}

# 用 SheetSage2-Refined 的 beat-v7u bar head 重切干净拍网格 + 逐小节拍号（meter.lab），修复"decoder 网格脏→节奏压扁/裁剪/丢音"。
# 实测：beat-v7u + --refresh-grid 后 sheet2jp `W_METER_MISMATCH`→0、被丢弃的音→0、真变拍(5/4·5/8·4/8…)保留。
# 用 `python -m sheetsage2_refined.beats`（真 numba 加速；**不**走 refined_meter.py 的 numba 桩，那条 `--audio` 路径很慢/易超时）→ `refined_meter.py --json --refresh-grid`。
# 原 beat.lab/downbeat.lab/meter.lab 备份为 `*.orig`；任何一步失败自动回退原网格，不阻断简谱。`JIANPU_REFINED_METER=0` 关。
REPO_ROOT="${REPO_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"

refine_meter_grid() {
  local outdir="$1" audio="${2:-}"
  [ "$JIANPU_REFINED_METER" = 1 ] || return 0
  [ -n "$audio" ] && [ -f "$audio" ] || return 0
  [ -f "$outdir/beat.lab" ] || return 0                       # 没有网格可刷
  [ -f "$REFINED_PKG/sheetsage2_refined/__main__.py" ] || return 0
  [ -x "$REFINED_PY" ] || return 0
  [ -f "$REFINED_MODEL/config.json" ] || return 0
  [ -f "$REFINED_MODEL/heads/beat-v7u.safetensors" ] || return 0
  [ -f "$REFINED_PKG/../refined_meter.py" ] || true          # 容忍布局
  local meter_py="$REPO_ROOT/audio/refined_meter.py"
  [ -f "$meter_py" ] || meter_py="$REFINED_PKG/../../audio/refined_meter.py"
  [ -f "$meter_py" ] || { echo "   ⚠️  未找到 refined_meter.py，跳过 beat-v7u 网格重切"; return 0; }
  local tmp; tmp="$(mktemp -d)"
  local beats_json="$tmp/beats.json"
  # 备份（只备份一次，不覆盖已有 *.orig，避免重复跑时把已刷新的网格当原始备份）
  [ -f "$outdir/beat.lab.orig" ] || cp -f "$outdir/beat.lab" "$outdir/beat.lab.orig" 2>/dev/null || true
  if [ -f "$outdir/downbeat.lab" ]; then [ -f "$outdir/downbeat.lab.orig" ] || cp -f "$outdir/downbeat.lab" "$outdir/downbeat.lab.orig" 2>/dev/null || true; fi
  if [ -f "$outdir/meter.lab" ]; then [ -f "$outdir/meter.lab.orig" ] || cp -f "$outdir/meter.lab" "$outdir/meter.lab.orig" 2>/dev/null || true; fi
  # 1) 真 numba 的 beat-v7u → <song>.beats.json
  if PYTHONPATH="$REFINED_PKG" "$REFINED_PY" -m sheetsage2_refined.beats "$audio" \
      --model "$REFINED_MODEL" --out-dir "$tmp" --device "$REFINED_DEVICE" >/dev/null 2>&1; then
    local found; found="$(find "$tmp" -name '*.beats.json' 2>/dev/null | head -1)"
    [ -n "$found" ] && beats_json="$found"
  fi
  # 2) 用已算好的 head JSON → refresh-grid（无需再跑模型；REFINED_PY 跑 refined_meter.py）
  if [ -s "$beats_json" ] && \
     "$REFINED_PY" "$meter_py" --json "$beats_json" --out "$outdir" --refresh-grid >/dev/null 2>&1; then
    echo "   [简谱] beat-v7u 重切拍网格 + 逐小节拍号（--refresh-grid；原 *.orig 已备份；JIANPU_REFINED_METER=0 关）"
  else
    # 失败回退：恢复原网格
    if [ -f "$outdir/beat.lab.orig" ]; then mv -f "$outdir/beat.lab.orig" "$outdir/beat.lab" 2>/dev/null || true; fi
    if [ -f "$outdir/downbeat.lab.orig" ]; then mv -f "$outdir/downbeat.lab.orig" "$outdir/downbeat.lab" 2>/dev/null || true; fi
    if [ -f "$outdir/meter.lab.orig" ]; then mv -f "$outdir/meter.lab.orig" "$outdir/meter.lab" 2>/dev/null || true; fi
    echo "   ⚠️  beat-v7u 网格重切失败，已回退原拍网格（不影响转写/简谱）"
  fi
  rm -rf "$tmp" 2>/dev/null || true
}

# 转写结果 → jpFun 简谱（.jp/.svg/.png/.pdf），失败时降级为只出脚本与矢量图
make_jianpu() {
  local outdir="$1" audio="${2:-}"
  local node_bin py out
  refine_meter_grid "$outdir" "$audio"
  node_bin="$(find_node)" || {
    echo "   ⚠️  跳过简谱：找不到可用的 Node（有 dist/cli.mjs 时需 ≥18，否则需 ≥22.18）"
    echo "      当前 PATH 上的 node：$(command -v node 2>/dev/null || echo 无) $("$(command -v node 2>/dev/null || echo /usr/bin/node)" -v 2>/dev/null)"
    echo "      已查找：~/nvm/versions/node/*、PATH、/usr/local/bin、/usr/bin"
    return 1
  }
  local entry
  entry="$(plugin_entry)"
  if [ ! -f "$entry" ]; then
    echo "   ⚠️  跳过简谱：插件不存在（$PLUGIN_DIR）"
    return 1
  fi

  # refined 产物没有 score.abc，CLI 只认 beat.lab / events.tsv / melody lab
  # （多声部、和弦、PNG/PDF 都照常）；连 beat.lab 都没有的目录才会被跳过。
  if [ ! -f "$outdir/beat.lab" ] && [ ! -f "$outdir/melody_vocal.lab" ] && [ ! -f "$outdir/events.tsv" ]; then
    if [ ! -f "$outdir/beat.lab" ] && [ ! -f "$outdir/events.tsv" ] && [ ! -f "$outdir/melody_full.lab" ]; then
      echo "   ⚠️  跳过简谱：目录里没有 beat.lab / melody_*.lab / events.tsv，无从排谱"
      return 1
    fi
    echo "   [简谱] 由 beat.lab / melody lab 直接排谱（refined 产物的常规路径）"
  fi

  # PNG/PDF 与五线谱渲染要 playwright：优先 Refined 的 Python，其次 PATH
  py="$(find_jianpu_python)"

  local -a jargs=("$outdir" -o "$outdir" --python "${py:-python}" --notation "$JIANPU_NOTATION" --octave-shift "$JIANPU_OCTAVE")
  if [ "$JIANPU_ALL_VOICES" = 1 ]; then jargs+=(--all-voices); fi
  if [ "$JIANPU_STAFF" = 1 ]; then jargs+=(-f "jp,svg,png,pdf,je,staff"); fi
  # CLI 默认也改成了不标和弦，所以「要和弦」必须显式传 --chords，不能靠省略旗标
  if [ "$MELODY_ONLY" = 1 ]; then jargs+=(--no-chords); else jargs+=(--chords); fi
  if [ "$JIANPU_DEDUPE" = 1 ]; then jargs+=(--dedupe-adjacent-bars); fi
  # --je-from-lab 不再自动启用：该路径只写升号、不合并 tie、丢等音写法，
  # 与 generateJe（量化路径）写法不等价，产物不可写回。数字谱一律走 generateJe。
  # 有原始音频就做音频核对：把"真反复"和"转写多写的重复"分开
  if [ -n "$audio" ] && [ -f "$audio" ] && [ "$JIANPU_DEDUPE" = 1 -o "$JIANPU_AUDIO_CHECK" = 1 ]; then
    jargs+=(--audio "$audio" --audio-check)
  fi

  echo
  local mode_label="两种记谱"
  [ "$JIANPU_NOTATION" = "fixed" ] && mode_label="固定调"
  [ "$JIANPU_NOTATION" = "movable" ] && mode_label="首调"
  echo "[简谱] 用 jpFun 排版（$node_bin · Node $("$node_bin" -p 'process.versions.node' 2>/dev/null)）$([ "$JIANPU_ALL_VOICES" = 1 ] && echo " · 多声部") · ${mode_label}$([ "$MELODY_ONLY" = 1 ] && echo " · 不标和弦")"
  "$node_bin" "$PLUGIN_DIR/src/cli.ts" ${jargs[@]+"${jargs[@]}"} 2>&1 | sed 's/^/   /'
  local rc=${PIPESTATUS[0]}

  if [ "$rc" -ne 0 ]; then
    echo "   PNG/PDF 失败，改为只出 .jp 与 .svg …"
    "$node_bin" "$entry" ${jargs[@]+"${jargs[@]}"} -f jp,svg 2>&1 | sed 's/^/   /'
    rc=${PIPESTATUS[0]}
  fi

  if [ "$rc" -eq 0 ]; then
    echo "   ✅ 简谱已生成："
    local d
    for d in "$outdir"/固定调简谱 "$outdir"/首调简谱 "$outdir"/五线谱; do
      [ -d "$d" ] || continue
      echo "      $(basename "$d")/"
      ls -1sh "$d" 2>/dev/null | sed 's/^/        /'
    done
    echo "      本地编辑试听：打开简谱工坊（score-browser），编辑视图直接改谱"
    echo "      在线编辑器备选： https://madderscientist.github.io/jpFun/playground/"
  else
    echo "   ⚠️  简谱生成失败（退出码 $rc），转写产物不受影响"
  fi
  return 0
}

# ------------------------------------------------------------- 执行推理 ----
# SheetSage2-Refined：转写 → JSON → 我们那套 lab 产物
run_refined() {
  local audio="$1" outdir="$2"
  [ -f "$REFINED_PKG/sheetsage2_refined/__main__.py" ] && [ -x "$REFINED_PY" ] \
    && [ -f "$REFINED_MODEL/config.json" ] \
    || die "找不到 Refined 包/解释器/模型：REFINED_PKG=$REFINED_PKG REFINED_PY=$REFINED_PY REFINED_MODEL=$REFINED_MODEL"
  local tmp
  tmp="$(mktemp -d)"
  # libsndfile 完全读不了的格式（m4a/aac/wma/alac）一律先转 wav；
  # 其它格式做一次「模拟模型第一步」的全曲解码预检（实测 0.2 秒/首，正常音频仍直通零开销），
  # 读不通再用 FFmpeg 兜底。见过 mp3 尾部带填充/坏帧，libsndfile 1.2.2 解码到 ~180s
  # 抛 Unspecified internal error，整首转写直接报废，而 ffmpeg 能完整解码。
  # 预检等价于模型里的 sf.read(path, dtype="float32", always_2d=True)：只在内存里解码，不落盘。
  local ext="${audio##*.}"
  ext="$(echo "$ext" | tr '[:upper:]' '[:lower:]')"
  # 用绝对路径：下面的段落/调性/和弦/题材几步会先 cd 进 $tmp 再跑，
  # 命令行传相对路径（README 里的 `song.mp3`）时，那些子进程会找不到音频。
  local model_in
  model_in="$(readlink -f "$audio" 2>/dev/null || printf '%s' "$audio")"
  local need_cvt=0 cvt_reason=""
  case "$ext" in
    m4a|aac|wma|alac)
      need_cvt=1; cvt_reason="$ext 格式 libsndfile 读不了"
      ;;
    *)
      if ! "$REFINED_PY" -c \
        'import sys,soundfile as sf;sf.SoundFile(sys.argv[1]).read(-1,dtype="float32",always_2d=True)' \
        "$audio" >/dev/null 2>&1; then
        need_cvt=1; cvt_reason="libsndfile 解码预检失败（$ext，可能有坏帧或尾部垃圾数据）"
      fi
      ;;
  esac
  if [ "$need_cvt" = 1 ]; then
    if command -v ffmpeg >/dev/null 2>&1; then
      echo "   [0/2] $cvt_reason，先用 FFmpeg 转成 wav…"
      # 临时文件沿用原歌名——模型产物 JSON 的 audio 字段会变成它的文件名，
      # 谱面标题取自这里（曾因叫 audio.wav 导致歌名显示成「audio」）
      ffmpeg -y -loglevel error -i "$audio" -ar 44100 -ac 2 "$tmp/$(basename "${audio%.*}").wav" \
        || { echo "   ❌ FFmpeg 转换失败"; rm -rf "$tmp"; return 1; }
      model_in="$tmp/$(basename "${audio%.*}").wav"
    else
      echo "   ❌ $cvt_reason，需要 FFmpeg 转码（本机没找到 ffmpeg），先安装："
      echo "      https://ffmpeg.org/download.html 或系统包管理器装 ffmpeg"
      rm -rf "$tmp"; return 1
    fi
  fi
  # 转写设备：默认 cpu；--device auto / cuda[:N] 在这台机器上可用就走 GPU，
  # 跑了失败（OOM、驱动/版本不匹配等）退 CPU 再试一次——宁可慢，不要整首废掉
  local dev
  dev="$(resolve_refined_device)"
  local -a dev_try=("$dev")
  [ "$dev" != cpu ] && dev_try+=(cpu)
  local dev_ok=0 dev_it
  for dev_it in "${dev_try[@]}"; do
    echo "   [1/2] 转写（SheetSage2-Refined，$dev_it）…"
    # chunk 默认由 refined_run.py 按后端自动决定：仅 ROCm/AMD GPU 腿默认 128（gfx1031
    # 无 flash/efficient kernel），NVIDIA/CPU 不强制；用户显式 export REFINED_SDPA_CHUNK（含 0）优先。
    # 未设置时传空串让 wrapper 自动探测；不能用 :-0，否则会把自动默认强行关成 0。
    if PYTHONPATH="$REFINED_PKG" REFINED_SDPA_CHUNK="${REFINED_SDPA_CHUNK-}" \
         "$REFINED_PY" "$TOOLS_DIR/audio/refined_run.py" "$model_in" \
         --model "$REFINED_MODEL" --device "$dev_it" --out-dir "$tmp"; then
      dev_ok=1
      break
    fi
    # 失败那趟可能留半截 JSON，别让后面 ls -t 挑到它
    rm -f "$tmp"/*.json 2>/dev/null
    [ "$dev_it" != cpu ] && echo "   ⚠️  $dev_it 那趟没跑成（显存不足或 CUDA 不可用？），退 CPU 再试一次…"
  done
  [ "$dev_ok" = 1 ] || { rm -rf "$tmp"; return 1; }
  local js
  js="$(ls -t "$tmp"/*.json 2>/dev/null | head -1)"
  [ -z "$js" ] && { echo "   ❌ Refined 没产出 JSON"; rm -rf "$tmp"; return 1; }
  # Sections + keys share one SheetSage2-Refined encoder pass when both are enabled.
  # Shared outputs are upstream-compatible; independently run/fall back per head.
  local secjson=""
  local keyjson=""
  local -a secarg=()
  if [ "$KEYHEAD" = 1 ]; then
    echo "   [1.5/2] 段落头 + 调性头共享编码器…"
    ( cd "$tmp" && PYTHONPATH="$REFINED_PKG" timeout 900 "$REFINED_PY" "$TOOLS_DIR/audio/shared_sections_keys.py" "$model_in" \
        --model "$REFINED_MODEL" --device cpu \
        --sections-out-dir "$tmp/outputs/sections" --keys-out-dir "$tmp/outputs/keys" \
        >/dev/null 2>&1 ) || true
    secjson="$(ls -t "$tmp"/outputs/sections/*.sections.json 2>/dev/null | head -1 || true)"
    keyjson="$(ls -t "$tmp"/outputs/keys/*.keys.json 2>/dev/null | head -1 || true)"
  else
    # Sections always run; keys are optional.
    ( cd "$tmp" && PYTHONPATH="$REFINED_PKG" timeout 600 "$REFINED_PY" -m sheetsage2_refined.sections "$model_in" \
        --model "$REFINED_MODEL" --device cpu >/dev/null 2>&1 ) || true
    secjson="$(ls -t "$tmp"/outputs/sections/*.sections.json 2>/dev/null | head -1 || true)"
  fi

  # Failure of the shared attempt must not lose either independently runnable output.
  if [ -z "$secjson" ]; then
    ( cd "$tmp" && PYTHONPATH="$REFINED_PKG" timeout 600 "$REFINED_PY" -m sheetsage2_refined.sections "$model_in" \
        --model "$REFINED_MODEL" --device cpu >/dev/null 2>&1 ) || true
    secjson="$(ls -t "$tmp"/outputs/sections/*.sections.json 2>/dev/null | head -1 || true)"
  fi
  if [ -n "$secjson" ]; then secarg=(--sections-json "$secjson"); fi

  keyarg=()
  if [ "$KEYHEAD" = 1 ]; then
    if [ -z "$keyjson" ]; then
      echo "   ⚠️  共享编码器调性头没跑成，独立重试调性头…"
      ( cd "$tmp" && PYTHONPATH="$REFINED_PKG" timeout 900 "$REFINED_PY" -m sheetsage2_refined.keys \
          "$model_in" --model "$REFINED_MODEL" --device cpu >/dev/null 2>&1 ) || true
      keyjson="$(ls -t "$tmp"/outputs/keys/*.keys.json 2>/dev/null | head -1 || true)"
    fi
    if [ -n "$keyjson" ]; then
      keyarg=(--keys-json "$keyjson")
    else
      echo "   ⚠️  调性头没跑成，key.lab 沿用解码器那份"
    fi
  fi
  echo "   [2/2] 转成 lab 产物…"
  # --audio 传原始文件：模型跑的是转码后的临时 wav（没标签），曲名/艺人要从真源文件读
  "$REFINED_PY" "$TOOLS_DIR/audio/refined_transcribe.py" --json "$js" --out "$outdir" \
    --audio "$audio" "${secarg[@]}" "${keyarg[@]}"
  local rc=$?
  # 和弦换源：Refined 自己的和弦头只到「根音 + 三/七和弦」那一档（slash chords 0.520、
  # tension 召回 0.232），Tsumugi-Chords 是同一作者的独立和弦模型（slash 0.641、root 0.899），
  # 而它读的拍点/下拍/调性本来就是 Refined 的产物——所以把刚落盘的
  # beat.lab / downbeat.lab / key.lab 直接喂回去（tools/audio/chords_tsumugi.py）：
  # 和弦边界与谱面的小节网格严格同源，也不用再下一份 2.8GB 的拍/调权重。
  # 写法用 symbol（Am7/G、F#add9/A#），斜杠后面是音名，不是 Harte 的度数（b3/b7）。
  # 设备交给 --device auto：这台机器有 ROCm 就 8~15 秒/首，纯 CPU 约曲长的 26%（197 秒实测 51 秒）；
  # auto 那趟跑失败再退 --device cpu 试一次，仍失败才保留 Refined 那份——只打提示，不挡转写。
  # 必须在 rm -rf "$tmp" 之前跑：model_in 可能是那个临时目录里的转码 wav。
  if [ "$CHORDS_TSUMUGI" = 1 ] && [ "$MELODY_ONLY" = 0 ]; then
    if [ -x "$TSUMUGI_PY" ]; then
      echo "   和弦改由 Tsumugi-Chords 供给（symbol，设备 auto，$TSUMUGI_PY）…"
      timeout 900 "$TSUMUGI_PY" "$TOOLS_DIR/audio/chords_tsumugi.py" "$outdir" "$model_in" \
        --notation symbol --device auto --model "$TSUMUGI_MODEL" --out "$outdir/chord.lab" \
        || { echo "   ⚠️  auto（GPU）那趟没跑成，退 CPU 再试一次…"
             timeout 1800 "$TSUMUGI_PY" "$TOOLS_DIR/audio/chords_tsumugi.py" "$outdir" "$model_in" \
               --notation symbol --device cpu --model "$TSUMUGI_MODEL" --out "$outdir/chord.lab" \
               || echo "   ⚠️  Tsumugi 和弦没跑成，chord.lab 沿用 Refined 那份"; }
    else
      echo "   ℹ️  没跑 Tsumugi（TSUMUGI_PY=$TSUMUGI_PY 不可执行；没显式指定时依次找安装根 tsumugi-venv、~/sheetref/tsumugi-gpu、Refined venv），和弦沿用 Refined 那份"
    fi
  fi
  # 题材标签：Tsumugi-Genres 读 Refined 的冻结编码器，输出整首 137 路流派分数。
  # 默认跑（只多一遍编码器前向，CPU 约 0.1× 实时）；失败只提示，不挡转写。
  # 必须赶在 rm -rf "$tmp" 之前：model_in 可能是临时目录里的转码 wav。
  if [ "$GENRES_TSUMUGI" = 1 ]; then
    if [ -x "${TSUMUGI_GENRES_PY:-}" ]; then
      echo "   题材标签由 Tsumugi-Genres 供给（设备 auto，$TSUMUGI_GENRES_PY）…"
      timeout 900 "$TSUMUGI_GENRES_PY" "$TOOLS_DIR/audio/genres_tsumugi.py" "$model_in" \
        --out "$outdir" --device auto --top 5 --model "$TSUMUGI_GENRES_MODEL" \
        || { echo "   ⚠️  auto（GPU）那趟没跑成，退 CPU 再试一次…"
             timeout 1800 "$TSUMUGI_GENRES_PY" "$TOOLS_DIR/audio/genres_tsumugi.py" "$model_in" \
               --out "$outdir" --device cpu --top 5 --model "$TSUMUGI_GENRES_MODEL" \
               || echo "   ⚠️  Tsumugi 题材没跑成，genres.json 本次不生成"; }
    else
      echo "   ℹ️  没跑题材标签（没找到装了 Tsumugi-Genres 的解释器：TSUMUGI_GENRES_PY / 安装根 tsumugi-venv / ~/sheetref/tsumugi-gpu / Refined venv / conda tsumugi），genres.json 本次不生成"
    fi
  fi
  # 原始模型 JSON 也留一份：lab 是有损压缩（网格吸附、默认只挑一条声部、同名相邻段合并），
  # 原始 events 在手，将来改排谱规则可以离线重排、也能跟手改稿对账，不必重跑几分钟的模型。
  # 体积实测：约 0.7 KB/秒（300 秒的歌 ≈ 200 KB/首），跟一首无损音频比可以忽略，不压缩好读好改
  mkdir -p "$outdir/notation"
  cp -f "$js" "$outdir/notation/model.json" 2>/dev/null \
    || echo "   ⚠️  原始 JSON 没存下（不影响产物）：$js"
  [ -n "${secjson:-}" ] && cp -f "$secjson" "$outdir/notation/model.sections.json" 2>/dev/null
  [ -n "${keyjson:-}" ] && cp -f "$keyjson" "$outdir/notation/model.keys.json" 2>/dev/null
  rm -rf "$tmp"
  return $rc
}

# --------------------------------------------------------- 分 stem 双声部 ----
# 模型是单声部的：整曲混音里人声轨和器乐轨同时发声的音符对恒为 0。
# 剥掉伴奏再各转一遍，两条线才可能同时存在；GPU 只用来分离（分离 6.4× 提速，
# 转写在 GPU 上只有 1.1× 而且整首会撑爆显存），细节见 tools/audio/stem_voices.py 文件头。
run_stems() {
  local audio="$1" outdir="$2"
  echo
  echo "[3/3] 分 stem 出真双声部（demucs 分离=$STEMS_DEVICE + 两遍 CPU 转写，约 8 分钟）"
  "$REFINED_PY" "$TOOLS_DIR/audio/stem_voices.py" "$outdir" --audio "$audio" --device "$STEMS_DEVICE" \
    || echo "   ⚠️  分 stem 没跑成，前面那份单声部谱不受影响"
}

# --------------------------------------------------------- 交互式流程 ----
list_samples() {
  local i=1 f
  while IFS= read -r f; do
    printf '        %d) %s\n' "$i" "$(basename "$f")"
    i=$((i + 1))
  done < <(find "$SAMPLES_DIR" -maxdepth 1 -type f \
             \( -iname '*.wav' -o -iname '*.mp3' -o -iname '*.flac' \
                -o -iname '*.m4a' -o -iname '*.ogg' \) 2>/dev/null | sort)
}

get_sample_at() {
  local want="$1" i=1 f
  while IFS= read -r f; do
    if [ "$i" -eq "$want" ]; then printf '%s' "$f"; return 0; fi
    i=$((i + 1))
  done < <(find "$SAMPLES_DIR" -maxdepth 1 -type f \
             \( -iname '*.wav' -o -iname '*.mp3' -o -iname '*.flac' \
                -o -iname '*.m4a' -o -iname '*.ogg' \) 2>/dev/null | sort)
  return 1
}

interactive_main() {
  local answer audio="" outdir="" outroot

  # ---- 选音频 ----
  echo
  echo "[2/3] 选择音频文件（可把文件直接拖进本窗口）"
  echo "      示例音频（仅供参考，回车是输入自己的歌曲）："
  list_samples
  echo "        0) 手动输入 / 拖入文件路径"
  echo
  read -r -p "      音频路径（也可输入上面的编号选示例）：" answer || true
  answer="$(clean_path "$answer")"

  if [ -z "$answer" ]; then
    read -r -e -p "      音频路径：" audio || true
    audio="$(clean_path "$audio")"
  elif [[ "$answer" =~ ^[0-9]+$ ]]; then
    if [ "$answer" -eq 0 ]; then
      read -r -e -p "      音频路径：" audio || true
      audio="$(clean_path "$audio")"
    else
      audio="$(get_sample_at "$answer")" || die "无效编号：$answer"
    fi
  else
    audio="$answer"
  fi

  [ -n "$audio" ] || die "没有提供音频文件"
  [ -f "$audio" ] || die "文件不存在：$audio"
  echo "      → $(basename "$audio")"

  # ---- 选项 ----
  echo
  echo "[3/3] 选项（直接回车＝默认；refined 整首统一建模，无需分段）"
  read -r -p "      简谱里不要和弦标记（只留主旋律）？ [Y/n] " answer || true
  [[ "${answer:-Y}" =~ ^[Nn] ]] && MELODY_ONLY=0

  if [ "$JIANPU" = 1 ]; then
    read -r -p "      转写完顺便排简谱（jpFun .jp/.svg/.png/.pdf）？ [Y/n] " answer || true
    if [[ "${answer:-Y}" =~ ^[Nn] ]]; then
      JIANPU=0
    else
      read -r -p "        多声部（stem 双声部出两行，普通转写合并成完整旋律）？ [y/N] " answer || true
      [[ "${answer:-}" =~ ^[Yy] ]] && JIANPU_ALL_VOICES=1

      read -r -p "        顺便排五线谱（五线谱/staff_00N.png + staff.pdf）？ [y/N] " answer || true
      [[ "${answer:-}" =~ ^[Yy] ]] && JIANPU_STAFF=1
    fi
  fi

  outroot="$(pick_out_root)"
  read -r -p "      输出目录（回车＝$outroot/<文件名>）：" answer || true
  answer="$(clean_path "${answer:-}")"
  if [ -z "$answer" ]; then
    outdir="$outroot/$(safe_name "$(basename "${audio%.*}")")"
  else
    outdir="$answer"
  fi
  mkdir -p "$outdir" 2>/dev/null || die "输出目录无法创建：$outdir"

  # ---- 转写 ----
  echo
  echo "[4/4] 开始转写（SheetSage2-Refined，设备 $REFINED_DEVICE；首次加载模型约 10 秒，长歌约 3-6 分钟）"
  echo "      音频：$audio"
  echo "      输出：$outdir"
  echo
  run_refined "$audio" "$outdir"
  local rc=$?

  echo
  if [ "$rc" -ne 0 ]; then
    echo "❌ 转写失败（退出码 $rc）"
    pause
    return "$rc"
  fi

  echo "✅ 转写完成，产物目录：$outdir"
  echo "---------------------------------------------------------------"
  ls -1sh "$outdir" 2>/dev/null | sed 's/^/   /'
  echo "---------------------------------------------------------------"
  echo "   beat/downbeat/meter/melody/chord/key = 拍网格与标注（lab）"
  echo "   排简谱/五线谱：  $0 --jianpu-only \"$outdir\""

  if [ "$JIANPU" = 1 ]; then
    make_jianpu "$outdir" "$audio"
  fi

  if [ "$INTERACTIVE" = 1 ] && command -v xdg-open >/dev/null 2>&1; then
    read -r -p "      打开输出目录？ [y/N] " answer || true
    [[ "${answer:-}" =~ ^[Yy] ]] && xdg-open "$outdir" >/dev/null 2>&1 &
  fi
  pause
  return 0
}

# ------------------------------------------------------------------ 入口 ----
main() {
  banner

  # 已退役的 base 专用入口：给出明确提示
  case "${1:-}" in
    --render-only)
      echo "❌ --render-only 已停用（那是 base 产物的补渲染）；refined 排五线谱请用 --jianpu-staff。" >&2
      pause; return 2 ;;
    --engine)
      echo "❌ --engine 已停用：base 引擎已退役，现在只用 refined。" >&2
      pause; return 2 ;;
  esac

  # 只排简谱：不转写，直接对已有产物目录跑
  if [ "${1:-}" = "--jianpu-only" ]; then
    local target="${2:-}"
    if [ -z "$target" ]; then
      echo "用法: $0 --jianpu-only <已转写的输出目录> [--jianpu-dedupe] [--jianpu-audio 音频]" >&2
      pause
      return 2
    fi
    target="$(clean_path "$target")"
    [ -d "$target" ] || { echo "❌ 目录不存在：$target" >&2; pause; return 2; }
    shift 2
    # 其余开关继续生效；带值的开关用 while/shift 逐个吃（for 循环里 shift 不生效）
    local expect=""
    while [ "$#" -gt 0 ]; do
      local a="$1"
      if [ -n "$expect" ]; then
        case "$expect" in
          audio) AUDIO_HINT="$(clean_path "$a")" ;;
          octave) JIANPU_OCTAVE="$a" ;;
        esac
        expect=""
        shift
        continue
      fi
      case "$a" in
        --jianpu-all-voices) JIANPU_ALL_VOICES=1 ;;
        --jianpu-staff)      JIANPU_STAFF=1 ;;
        --jianpu-movable)    JIANPU_NOTATION="movable" ;;
        --jianpu-fixed)      JIANPU_NOTATION="fixed" ;;
        --no-chords|--melody-only) MELODY_ONLY=1 ;;
        --chords) MELODY_ONLY=0 ;;
        --no-chords-tsumugi) CHORDS_TSUMUGI=0 ;;
        --genres)            GENRES_TSUMUGI=1 ;;
        --no-genres)         GENRES_TSUMUGI=0 ;;
        --jianpu-dedupe)     JIANPU_DEDUPE=1 ;;
        --jianpu-audio)      expect="audio" ;;
        --jianpu-octave)     expect="octave" ;;
      esac
      shift
    done
    # 模式 2 也问一句五线谱——原来只有转写流程问，生成时没选后面想补就得重跑
    if [ "$INTERACTIVE" = 1 ]; then
      if [ "$JIANPU_STAFF" != 1 ]; then
        read -r -p "      顺便排五线谱（五线谱/staff_00N.png + staff.pdf）？ [y/N] " answer || true
        [[ "${answer:-}" =~ ^[Yy] ]] && JIANPU_STAFF=1
      fi
    fi
    # 只排简谱不需要 Python / Refined，直接交给 make_jianpu（它自己找 Node）
    make_jianpu "$target" "$AUDIO_HINT"
    pause
    return 0
  fi

  if [ "$#" -gt 0 ]; then
    # 命令行模式：<音频> [--output DIR] + 简谱开关（refined 转写）
    local audio="" outdir="" expect="" a
    while [ "$#" -gt 0 ]; do
      a="$1"
      if [ -n "$expect" ]; then
        case "$expect" in
          out)     outdir="$a" ;;
          octave)  JIANPU_OCTAVE="$a" ;;
          audio)   AUDIO_HINT="$(clean_path "$a")" ;;
          stemsdev) case "$a" in auto|gpu|cpu) STEMS_DEVICE="$a" ;;
                      *) echo "⚠️  --stems-device 取值应为 auto/gpu/cpu，忽略" >&2 ;; esac ;;
          device)  REFINED_DEVICE="$a" ;;
        esac
        expect=""
        shift
        continue
      fi
      case "$a" in
        --output|-o|--output=*) case "$a" in --output=*) outdir="${a#--output=}" ;; *) expect="out" ;; esac ;;
        --melody-only)       MELODY_ONLY=1 ;;
        --chords)            MELODY_ONLY=0 ;;
        --no-key-head)       KEYHEAD=0 ;;
        --no-chords-tsumugi) CHORDS_TSUMUGI=0 ;;
        --genres)            GENRES_TSUMUGI=1 ;;
        --no-genres)         GENRES_TSUMUGI=0 ;;
        --stems)             STEMS=1 ;;
        --stems-device)      STEMS=1; expect="stemsdev" ;;
        --device)            expect="device" ;;
        --device=*)          REFINED_DEVICE="${a#--device=}" ;;
        --no-jianpu)         JIANPU=0 ;;
        --jianpu)            JIANPU=1 ;;
        --jianpu-all-voices) JIANPU=1; JIANPU_ALL_VOICES=1 ;;
        --jianpu-staff)      JIANPU=1; JIANPU_STAFF=1 ;;
        --jianpu-movable)    JIANPU=1; JIANPU_NOTATION="movable" ;;
        --jianpu-fixed)      JIANPU=1; JIANPU_NOTATION="fixed" ;;
        --jianpu-dedupe)     JIANPU_DEDUPE=1 ;;
        --jianpu-audio)      expect="audio" ;;
        --jianpu-octave)     JIANPU=1; expect="octave" ;;
        *) [ -z "$audio" ] && [ -f "$a" ] && audio="$a" ;;
      esac
      shift
    done
    if [ -n "$expect" ]; then
      echo "⚠️  开关缺少取值（--device / --jianpu-octave / --jianpu-audio / --stems-device），已忽略" >&2
      expect=""
    fi
    case "$REFINED_DEVICE" in
      cpu|auto|cuda|cuda:*) ;;
      *) echo "⚠️  --device 取值应为 auto/cpu/cuda[:N]，改用 cpu" >&2; REFINED_DEVICE="cpu" ;;
    esac
    [ -n "$audio" ] || die "没有给出音频文件（用法：$0 song.mp3 [--output DIR]，详见文件头注释）"

    check_env
    if [ -z "$outdir" ]; then
      outdir="$(pick_out_root)/$(safe_name "$(basename "${audio%.*}")")"
    fi
    mkdir -p "$outdir" 2>/dev/null || die "输出目录无法创建：$outdir"
    echo
    echo "[2/3] 转写（SheetSage2-Refined，设备 $REFINED_DEVICE）"
    echo "      音频：$audio"
    echo "      输出：$outdir"
    echo
    run_refined "$audio" "$outdir"
    local rc=$?
    if [ "$rc" -ne 0 ]; then
      echo
      echo "❌ 转写失败（退出码 $rc）"
      pause
      return "$rc"
    fi
    echo "✅ 转写完成，产物目录：$outdir"
    if [ "$JIANPU" = 1 ]; then
      make_jianpu "$outdir" "${AUDIO_HINT:-$audio}"
    fi
    if [ "$STEMS" = 1 ]; then
      run_stems "$audio" "$outdir"
    fi
    pause
    return 0
  fi

  if [ "$INTERACTIVE" != 1 ]; then
    die "非交互环境请传参数，例如：$0 song.mp3 --output /tmp/out（详见文件头注释）"
  fi

  check_env
  interactive_main
}

main "$@"
exit $?
