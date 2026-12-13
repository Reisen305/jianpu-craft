#!/usr/bin/env python3
"""把 jpFun 生成的 SVG 页面光栅化为 PNG 与 PDF。

stdin  : JSON {"pages": ["<svg>...</svg>", ...]}
用法   : rasterize.py --outdir DIR --name score [--png] [--pdf] [--scale 2]
stdout : 每行一个产出的文件路径
依赖   : playwright + chromium（sheetsage2 conda 环境内已安装）

PNG 逐页输出（多页时 score-1.png、score-2.png …），PDF 同样逐页输出。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path


def _svg_size(svg: str) -> tuple[float, float]:
    m = re.search(r'<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"', svg)
    if m:
        return float(m.group(1)), float(m.group(2))
    m = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', svg)
    if m:
        return float(m.group(1)), float(m.group(2))
    return 794.0, 1123.0


def _html(svg: str) -> str:
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>
html,body{{margin:0;padding:0;background:#fff;}}
svg{{display:block;}}
</style></head><body>{svg}</body></html>"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--outdir", type=Path, required=True)
    ap.add_argument("--name", default="score")
    ap.add_argument("--png", action="store_true")
    ap.add_argument("--pdf", action="store_true")
    ap.add_argument("--scale", type=float, default=2.0)
    args = ap.parse_args()

    try:
        payload = json.load(sys.stdin)
        pages: list[str] = payload["pages"]
    except Exception as exc:  # noqa: BLE001
        print(f"无法读取 stdin 中的 SVG 页面: {exc}", file=sys.stderr)
        return 2
    if not pages:
        print("没有可渲染的页面", file=sys.stderr)
        return 2

    args.outdir.mkdir(parents=True, exist_ok=True)
    produced: list[str] = []

    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for index, svg in enumerate(pages):
            width, height = _svg_size(svg)
            suffix = f"-{index + 1}" if len(pages) > 1 else ""
            page = browser.new_page(
                viewport={"width": int(round(width)), "height": int(round(height))},
                device_scale_factor=args.scale,
            )
            page.set_content(_html(svg), wait_until="load")
            page.wait_for_timeout(120)
            if args.png:
                out = args.outdir / f"{args.name}{suffix}.png"
                page.screenshot(path=str(out), full_page=True)
                produced.append(str(out))
            if args.pdf:
                out = args.outdir / f"{args.name}{suffix}.pdf"
                page.pdf(
                    path=str(out), width=f"{width}px", height=f"{height}px",
                    print_background=True,
                    margin={"top": "0", "bottom": "0", "left": "0", "right": "0"},
                )
                produced.append(str(out))
            page.close()
        browser.close()

    for item in produced:
        print(item)
    return 0


if __name__ == "__main__":
    sys.exit(main())
