#!/usr/bin/env bash
# 启动 score-browser 并打开浏览器（Linux）
cd "$(dirname "$0")"
# 本机覆盖（不入库）：同目录 local-env.sh 若存在则 source，由它设置 SHEET2JP_AI_ROOT / SHEETSAGE2_OUT_ROOT 等。
# 模板见 local-env.sh.example；启动器不再内置任何开发机绝对路径自动兜底。local-env.sh 仅本 .sh 读取。
if [ -f "./local-env.sh" ]; then
  # shellcheck disable=SC1091
  . "./local-env.sh"
fi
( sleep 1.5; xdg-open http://127.0.0.1:8317/ >/dev/null 2>&1 ) &
exec python3 server.py 8317
