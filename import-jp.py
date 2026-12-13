#!/usr/bin/env python3
"""导入外部简谱的命令行入口（实现放在 score-browser/import_jp.py，网页接口共用同一模块）。

    python3 jianpu-craft/import-jp.py <文件或目录> [...] [--root DIR] [--force] [--dry-run] [--name NAME]

例子：
    python3 jianpu-craft/import-jp.py "/path/to/outputs/audio/sheetsage2/Forever_Friends"
    python3 jianpu-craft/import-jp.py song.jpfun --dry-run
    python3 jianpu-craft/import-jp.py ./外部谱库 --force
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "score-browser"))
from import_jp import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
