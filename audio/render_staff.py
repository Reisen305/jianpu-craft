#!/usr/bin/env python3
"""把 ABC 渲染成**五线谱**（复用 SheetSage2 仓库里那份 abcjs + Chromium 渲染器）。

为什么单独一个脚本
------------------
简谱由 jpFun 排（`tools/sheet2jp`），五线谱则复用它：原模型仓库自带的渲染器
（`rendering_sheetsage2.py` + `render_assets/abcjs-basic-min.js`）本来就吃
「ABC + MIDI」，输出标准五线谱 PDF/SVG/PNG。这里只做一层薄封装：

* 2026-10-24 起 base 引擎退役，渲染器子集（纯标准库 + playwright，不含任何
  模型权重/推理代码）已从 models/audio/sheet/SheetSage2/ 搬到本目录：
  `tools/audio/SheetSage2/`；

* ABC 由我们自己生成（`src/toabc.ts`，把 lab/标注拼回 ABC），所以**没有 score.abc 的曲子
  也能出五线谱**；
* MIDI 用合并后的 `notation/song_melody.mid`（决定整体时长与试听对齐），
  用不到时给 `--duration` 也行。

用法：
  python tools/audio/render_staff.py --abc staff.abc --out 五线谱/ --format png
  python tools/audio/render_staff.py --abc staff.abc --midi notation/song_melody.mid \\
      --out 五线谱/ --format png,pdf,svg --python /path/to/python
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# 渲染器子集位于本目录下的 SheetSage2/（2026-10-24 起，base 模型目录已归档）
SHEET_DIR = Path(__file__).resolve().parent


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="ABC → 五线谱（PDF/SVG/PNG）")
    ap.add_argument("--abc", required=True, help="ABC 文件")
    ap.add_argument("--out", required=True, help="输出目录")
    ap.add_argument("--midi", default=None, help="可选：MIDI（只用于确定时长/对齐）")
    ap.add_argument("--duration", type=float, default=None, help="没有 MIDI 时手工给总时长（秒）")
    ap.add_argument("--format", default="png", help="pdf,svg,png，逗号分隔")
    ap.add_argument("--prefix", default="staff", help="输出文件名主干（默认 staff → staff_001.png）")
    ap.add_argument("--json", action="store_true", help="输出结构化结果")
    args = ap.parse_args(argv)

    abc_path = Path(args.abc).expanduser().resolve()
    if not abc_path.is_file():
        raise SystemExit(f"找不到 ABC：{abc_path}")
    out = Path(args.out).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    midi = Path(args.midi).expanduser().resolve() if args.midi else None
    if midi is not None and not midi.is_file():
        midi = None

    if str(SHEET_DIR) not in sys.path:
        sys.path.insert(0, str(SHEET_DIR))
    from SheetSage2.rendering_sheetsage2 import render_outputs  # noqa: E402

    assets = SHEET_DIR / "SheetSage2" / "render_assets"
    if not assets.is_dir():
        raise SystemExit(f"找不到 render_assets：{assets}")
    formats = tuple(x.strip().lower() for x in args.format.split(",") if x.strip())

    rendered = render_outputs(
        midi=midi, abc=abc_path, output_dir=out,
        audio=False, score=formats, assets_dir=assets, duration=args.duration,
    )
    # render_outputs 返回的是嵌套结构：{"score": {"png": [页...]}, "audio": {"mix": path}, "warnings": [...]}
    # 渲染器固定写 score_*，这里把页面改名成带前缀的，避免和模型自己的产物混淆
    renamed = {}
    warnings = []
    for group, value in (rendered or {}).items():
        if group == "warnings":
            warnings = value if isinstance(value, list) else [value]
            continue
        items = value if isinstance(value, dict) else {group: value}
        for key, files in items.items():
            files = files if isinstance(files, list) else [files]
            out_files = []
            for i, f in enumerate(files, 1):
                src = Path(f)
                if not src.exists():
                    continue
                dst = src.with_name(f"{args.prefix}_{i:03d}{src.suffix}" if len(files) > 1
                                   else f"{args.prefix}{src.suffix}")
                src.replace(dst)
                out_files.append(str(dst))
            renamed.setdefault(group, {})[key] = out_files if len(out_files) > 1 else (out_files[0] if out_files else None)

    # 页数变少时清掉上一轮的尾巴：渲染器只认 score_NNN.*，改名成 staff_NNN.* 之后它就看不见了，
    # 于是 8 页的旧谱换成 3 页后，staff_004…008 会一直留在盘上（网页大图/PDF 不会读，但会误导人）
    keep: set[Path] = set()
    for group_files in renamed.values():
        for files in group_files.values():
            for f in (files if isinstance(files, list) else [files]):
                if f:
                    keep.add(Path(f).resolve())
    for stale in sorted(out.glob(f"{args.prefix}_*")):
        if stale.suffix.lstrip(".").lower() in formats and stale.is_file() and stale.resolve() not in keep:
            stale.unlink(missing_ok=True)

    result = dict(abc=str(abc_path), midi=str(midi) if midi else None,
                  out=str(out), rendered=renamed, warnings=warnings)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=1))
    else:
        for group, value in renamed.items():
            for key, files in value.items():
                for f in (files if isinstance(files, list) else [files]):
                    print(f"      {group}/{key}: {f}")
        if warnings:
            print(f"      warnings: {warnings}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
