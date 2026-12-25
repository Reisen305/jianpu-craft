#!/usr/bin/env python3
"""运行时定位 node 可执行文件（score-browser 服务端与导入脚本共用）。

不能只写 "node" 靠 PATH：Windows 上 node 常装在 `%LOCALAPPDATA%\\nodejs`，
而网页服务若是从不带这条 PATH 的快捷方式/终端起的，子进程直接 FileNotFoundError，
症状就是「谱面编译不了 / 导入简谱说没有 node」但日志里只有 WinError 2。

查找顺序：`JIANPU_NODE` → PATH → Windows 常见安装位置 → `/usr/local/bin`、`/opt/homebrew/bin`。
全部找不到才回 "node"，让调用方报错可读。
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path


def node_bin() -> str:
    """返回可执行的 node 路径；找不到时返回 "node"（供调用方按 PATH/报错处理）。"""
    env = (os.environ.get("JIANPU_NODE") or "").strip()
    if env and Path(env).is_file():
        return env
    found = shutil.which("node")
    if found:
        return found
    local = os.environ.get("LOCALAPPDATA") or ""
    prog = os.environ.get("ProgramFiles") or ""
    prog86 = os.environ.get("ProgramFiles(x86)") or ""
    appdata = os.environ.get("APPDATA") or ""
    exe = "node.exe" if os.name == "nt" else "node"
    for cand in (Path(local) / "nodejs" / exe if local else None,
                 Path(prog) / "nodejs" / exe if prog else None,
                 Path(prog86) / "nodejs" / exe if prog86 else None,
                 Path(appdata) / "npm" / exe if appdata else None,
                 Path("/usr/local/bin") / exe, Path("/opt/homebrew/bin") / exe):
        if cand and Path(cand).is_file():
            return str(cand)
    return "node"


def node_available() -> bool:
    """node_bin() 是否真的能找到可执行文件（而不是兜底的 "node" 字面量）。"""
    node = node_bin()
    return Path(node).is_file() or bool(shutil.which(node))