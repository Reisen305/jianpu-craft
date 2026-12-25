#!/usr/bin/env bash
# =============================================================================
#  install.sh 模式与路径优先级的隔离测试（E5-2）
#
#  用法：bash score-browser/test_install_modes.sh
#  特点：不联网、不碰真实 $HOME / 真实仓库；全部在 mktemp 目录里，用 stub 命令
#        记录「安装器到底执行了什么」。用真实 bash 跑，Windows 上请在 WSL/Git Bash。
#  覆盖：默认模式只检测+补网页依赖、--web-deps-only、--runtime 复用/新建、
#        --cpu 单独给出不触发安装、--print-paths 的六种根优先级、local-env 读取。
# =============================================================================
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
STUB="$TMP/stub"; mkdir -p "$STUB" "$TMP/home"
LOG="$TMP/cmd.log"; : > "$LOG"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  ok   %s\n' "$*"; }
bad() { FAIL=$((FAIL+1)); printf '  FAIL %s\n' "$*"; }
has() { case "$2" in *"$1"*) return 0;; *) return 1;; esac; }
hasnt() { case "$2" in *"$1"*) return 1;; *) return 0;; esac; }

# ---------------------------------------------------------------- stub ----
cat > "$STUB/python3" <<'PY'
#!/usr/bin/env bash
echo "python3 $*" >> "$STUB_LOG"
case "$*" in
  *"-m venv"*)
    d="${*: -1}"; mkdir -p "$d/bin"
    cat > "$d/bin/python" <<'INNER'
#!/usr/bin/env bash
echo "venvpy $*" >> "$STUB_LOG"
case "$*" in
  *"import torch"*) [ "${FAKE_TORCH_OK:-0}" = 1 ] || exit 1 ;;
  *"import tsumugi"*) exit 1 ;;
esac
exit 0
INNER
    chmod +x "$d/bin/python";;
  *"version_info"*) exit 0;;
esac
exit 0
PY
cat > "$STUB/node" <<'SH'
#!/usr/bin/env bash
echo "node $*" >> "$STUB_LOG"
case "$*" in *"-p"*) echo 22.0.0;; esac
exit 0
SH
cat > "$STUB/npm" <<'SH'
#!/usr/bin/env bash
echo "npm $*" >> "$STUB_LOG"
mkdir -p node_modules/jpfun/dist && : > node_modules/jpfun/dist/index.js
exit 0
SH
cat > "$STUB/git" <<'SH'
#!/usr/bin/env bash
echo "git $*" >> "$STUB_LOG"
case "$*" in
  "clone "*)
    set -- $*; mkdir -p "${@: -1}" ;;
esac
exit 0
SH
chmod +x "$STUB"/python3 "$STUB"/node "$STUB"/npm "$STUB"/git

# 造一个最小「仓库内」副本：install.sh + server.py 标记 + sheet2jp
new_repo() {
  local d="$1"
  mkdir -p "$d/score-browser" "$d/sheet2jp" "$d/audio"
  cp "$ROOT/install.sh" "$d/install.sh"
  : > "$d/score-browser/server.py"
  cp "$ROOT/score-browser/piano2jp_config.py" "$d/score-browser/piano2jp_config.py"
  echo '{"name":"sheet2jp"}' > "$d/sheet2jp/package.json"
  chmod +x "$d/install.sh"
}

# Hermetic 子进程环境：不继承开发机的旧全局 AI/数据/运行时覆盖。
# 这些变量按设计的“外部/全局 env 优先”会压过 tmp local-env.sh 的 ${VAR:-默认} 与用例 fixture，
# 导致在带旧 SHEET2JP_AI_ROOT=/mnt/... 全局导出的开发机上出现隔离用例假失败（干净云主机不复现）。
# 只精确 -u 路径解析相关变量；保留受控 PATH/HOME/STUB_LOG 与 bash/npm/git/python3/临时目录等依赖，
# 不用宽泛 env -i；每个用例需要的覆盖（含 T8“外部 env 优先”）仍通过 run 的 VAR=VAL 显式注入。
SCRUB_OPTS=()
for _v in SHEET2JP_AI_ROOT SHEETSAGE2_OUT_ROOT \
          JIANPU_DATA_HOME JIANPU_CONFIG_HOME JIANPU_STATE_HOME JIANPU_RUNTIME_HOME JIANPU_MODELS_HOME JIANPU_CACHE_HOME \
          REFINED_ROOT REFINED_PKG REFINED_PY REFINED_MODEL REFINED_GPU_PY REFINED_ENV \
          TSUMUGI_PY TSUMUGI_GENRES_PY TSUMUGI_GENRES_MODEL TIFA_PY TIFA_MODEL \
          PIANO2JP_PY PIANO2JP_PM2S_REPO PM2S_REPO PIANO2JP_DEVICE \
          JP_ALLOWED_ROOTS; do
  SCRUB_OPTS+=( -u "$_v" )
done
unset _v

# run <dir> [VAR=VAL ...] -- <args...>
run() {
  local d="$1"; shift
  local envs=()
  while [ "$1" != "--" ]; do envs+=("$1"); shift; done
  shift
  : > "$LOG"
  ( cd "$d" && env "${SCRUB_OPTS[@]}" HOME="$TMP/home" PATH="$STUB:/usr/bin:/bin" STUB_LOG="$LOG" \
      "${envs[@]}" bash ./install.sh "$@" ) > "$TMP/out" 2>&1
  RC=$?
  OUT="$(cat "$TMP/out")"
  CMDLOG="$(cat "$LOG")"
}

echo "== T1 默认模式：补网页依赖、只检测运行时"
new_repo "$TMP/r1"
run "$TMP/r1" -- 
[ "$RC" = 0 ] && ok "退出码 0" || bad "退出码 $RC：$OUT"
has "npm install" "$CMDLOG" && ok "缺 jpfun 时执行 npm install" || bad "没跑 npm install"
[ -f "$TMP/r1/sheet2jp/node_modules/jpfun/dist/index.js" ] && ok "jpfun 落盘" || bad "jpfun 未生成"
has "未发现可用解释器" "$OUT" && ok "运行时只检测并提示" || bad "缺少检测提示"
hasnt "建 venv" "$OUT" && ok "未建 venv" || bad "默认模式不该建 venv"
hasnt "git clone" "$CMDLOG" && ok "未 clone（默认不更新代码）" || bad "默认模式执行了 git clone"

echo "== T2 默认模式重跑：jpfun 已在则跳过"
run "$TMP/r1" --
has "jpfun 已在" "$OUT" && ok "第二次跳过 npm" || bad "第二次仍安装"
hasnt "npm install" "$CMDLOG" && ok "未调用 npm" || bad "仍调用 npm"

echo "== T3 --web-deps-only：只装网页依赖"
new_repo "$TMP/r3"
run "$TMP/r3" -- --web-deps-only
has "npm install" "$CMDLOG" && ok "执行 npm install" || bad "未执行 npm install"
hasnt "转写运行时" "$OUT" && ok "完全不碰运行时" || bad "误入运行时路径"

echo "== T4 --runtime：显式 REFINED_PY 优先，只复用"
new_repo "$TMP/r4"
cat > "$TMP/r4/refined-py" <<'SH'
#!/usr/bin/env bash
echo "refined $*" >> "$STUB_LOG"
case "$*" in *"import torch"*) echo "2.4.0 (cpu)" ;; esac
exit 0
SH
chmod +x "$TMP/r4/refined-py"
run "$TMP/r4" "REFINED_PY=$TMP/r4/refined-py" -- --runtime
has "复用 REFINED_PY" "$OUT" && ok "复用显式解释器" || bad "没复用：$OUT"
hasnt "建 venv" "$OUT" && ok "未新建 venv" || bad "错误地新建 venv"
hasnt "pip install torch" "$CMDLOG" && ok "未装 torch" || bad "仍尝试装 torch"

echo "== T5 --runtime：没有现成解释器才建 venv（落在 JIANPU_RUNTIME_HOME）"
new_repo "$TMP/r5"
run "$TMP/r5" "JIANPU_RUNTIME_HOME=$TMP/rt5" -- --runtime
[ -x "$TMP/rt5/venv/bin/python" ] && ok "venv 建在运行时目录" || bad "venv 位置不对：$OUT"
has "pip install torch" "$CMDLOG" && ok "安装 torch" || bad "未安装 torch"
has "torch==2.14.1 torchaudio==2.11.0" "$CMDLOG" && ok "固定兼容的 torch/torchaudio 版本" || bad "torch 版本未固定"
has "Tsumugi-Chords" "$CMDLOG" && ok "安装 Tsumugi" || bad "未安装 Tsumugi"

echo "== T6 --cpu 单独给出不触发安装"
new_repo "$TMP/r6"
run "$TMP/r6" -- --cpu
[ "$RC" = 0 ] && ok "退出码 0" || bad "退出码 $RC"
hasnt "建 venv" "$OUT" && ok "未进入供给流程" || bad "被 --cpu 触发安装"
[ ! -e "$TMP/home/.local/share/jianpu-craft/runtime/refined-venv" ] && ok "未创建 venv" || bad "创建了 venv"

echo "== T7 --print-paths 根优先级"
new_repo "$TMP/r7a"
run "$TMP/r7a" -- --print-paths
has "未识别" "$OUT" && ok "普通 clone 不猜父目录" || bad "误识别父目录"
has "$TMP/home/.local/share/jianpu-craft" "$OUT" && ok "默认产物根＝OS 数据目录（与 server 同根）" || bad "默认产物根不对：$OUT"
has "$TMP/home/.local/share/jianpu-craft/runtime" "$OUT" && ok "默认运行时目录" || bad "运行时目录不对"

run "$TMP/r7a" "SHEET2JP_AI_ROOT=$TMP/AI" -- --print-paths
has "$TMP/AI/outputs/audio/sheetsage2" "$OUT" && ok "显式聚合根生效" || bad "聚合根未生效：$OUT"
has "$TMP/AI/models/audio/sheetsage2-refined/venv" "$OUT" && ok "venv 跟随聚合根" || bad "venv 未跟随"

run "$TMP/r7a" "SHEET2JP_AI_ROOT=$TMP/AI" "SHEETSAGE2_OUT_ROOT=$TMP/out1" "JIANPU_DATA_HOME=$TMP/out2" -- --print-paths
has "$TMP/out1" "$OUT" && ! has "$TMP/out2" "$OUT" \
  && ok "SHEETSAGE2_OUT_ROOT 优先于 JIANPU_DATA_HOME" || bad "产物根优先级错：$OUT"

run "$TMP/r7a" "JIANPU_DATA_HOME=$TMP/out2" -- --print-paths
has "$TMP/out2（JIANPU_DATA_HOME）" "$OUT" && ok "JIANPU_DATA_HOME 生效" || bad "JIANPU_DATA_HOME 未生效：$OUT"

run "$TMP/r7a" "JIANPU_RUNTIME_HOME=$TMP/rtx" -- --print-paths
has "$TMP/rtx" "$OUT" && ok "JIANPU_RUNTIME_HOME 生效" || bad "运行时覆盖未生效"

# 可识别的旧聚合布局：<AI>/tools/jianpu-craft + models 兄弟目录
mkdir -p "$TMP/AI2/tools" "$TMP/AI2/models/audio/sheetsage2-refined"
new_repo "$TMP/AI2/tools/jianpu-craft"
run "$TMP/AI2/tools/jianpu-craft" -- --print-paths
has "$TMP/AI2/outputs/audio/sheetsage2" "$OUT" && ok "旧布局自动识别" || bad "旧布局未识别：$OUT"

echo "== T8 local-env.sh：读入但外部 env 优先"
new_repo "$TMP/r8"
printf 'export SHEET2JP_AI_ROOT="${SHEET2JP_AI_ROOT:-%s}"\n' "$TMP/AI3" > "$TMP/r8/score-browser/local-env.sh"
run "$TMP/r8" -- --print-paths
has "$TMP/AI3" "$OUT" && ok "读到 local-env.sh" || bad "未读 local-env：$OUT"
run "$TMP/r8" "SHEET2JP_AI_ROOT=$TMP/AI4" -- --print-paths
has "$TMP/AI4" "$OUT" && ok "外部 env 覆盖 local-env" || bad "local-env 反覆盖了外部 env"

echo "== T9 --print-paths 显示纯钢琴环境（环境变量，不写盘）"
new_repo "$TMP/r9"
run "$TMP/r9" "PIANO2JP_PY=$TMP/p2j-py" "PIANO2JP_PM2S_REPO=$TMP/p2j-pm" -- --print-paths
has "$TMP/p2j-py" "$OUT" && has "纯钢琴 Python" "$OUT" && ok "显示 PIANO2JP_PY" || bad "未显示纯钢琴 Python：$OUT"
has "$TMP/p2j-pm" "$OUT" && has "纯钢琴 PM2S" "$OUT" && ok "显示 PIANO2JP_PM2S_REPO" || bad "未显示纯钢琴 PM2S：$OUT"
[ ! -e "$TMP/home/.local/share/jianpu-craft/.settings.json" ] \
  && ok "--print-paths 不写设置文件" || bad "--print-paths 误写设置文件"

echo "== T10 --piano2jp-py / --piano2jp-pm2s：校验并写入设置文件"
new_repo "$TMP/r10"
printf '#!/bin/sh\nexit 0\n' > "$TMP/r10/fake-python"; chmod +x "$TMP/r10/fake-python"
mkdir -p "$TMP/r10/PM2S/pm2s"
run "$TMP/r10" -- --web-deps-only --piano2jp-py "$TMP/r10/fake-python" --piano2jp-pm2s "$TMP/r10/PM2S"
has "--save-settings" "$CMDLOG" && ok "调用设置写入" || bad "未调用设置写入：$CMDLOG"
has "$TMP/home/.local/share/jianpu-craft/.settings.json" "$CMDLOG" \
  && ok "写入数据根 .settings.json" || bad "设置文件路径不对：$CMDLOG"
has "$TMP/r10/fake-python" "$CMDLOG" && has "$TMP/r10/PM2S" "$CMDLOG" \
  && ok "传入解释器与 PM2S 路径" || bad "未传入两个路径：$CMDLOG"
has "已写入设置文件" "$OUT" && ok "输出写入提示" || bad "缺少写入提示：$OUT"

echo "== T11 显式参数无效时失败且不写设置"
run "$TMP/r10" -- --web-deps-only --piano2jp-py "$TMP/r10/no-such-python"
[ "$RC" != 0 ] && ok "无效解释器返回非 0" || bad "无效解释器未失败"
has "不存在" "$OUT" && ok "给出原因" || bad "缺少错误原因：$OUT"
hasnt "--save-settings" "$CMDLOG" && ok "未写设置文件" || bad "无效参数仍调用写入"

echo
printf '通过 %d 项，失败 %d 项\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
