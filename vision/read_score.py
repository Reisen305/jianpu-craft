#!/usr/bin/env python3
"""用免费匿名视觉端点（Qwen2.5-VL-72B）读乐谱图 / PDF。

要点（2026-10-22 重写）：
  * 不再依赖 Playwright —— 本机没装，原来的 shrink() 会直接崩。改用 PIL 缩放。
  * 支持直接喂 PDF（pdftoppm 栅格化），省得手工转图。
  * **按行裁剪**：整页丢给模型时，简谱的离散数字极易漏读（实测首行 38 音只命中 6/38）。
    先把版面切成「行」（五线谱的 system / 简谱的一行数字），一次只读 10~20 个音。

三种用法：

  1) 整页（老用法，等价于旧脚本）：
       python read_score.py 图.png "描述这张图"

  2) 自动列出检测到的行（不发请求，先看切得对不对）：
       python read_score.py 谱.pdf --list-lines

  3) 按行逐行读（发 N 次请求）：
       python read_score.py 谱.pdf --prompt "读出这行的简谱数字" --lines all

限速：端点约 **2 次/分钟**。脚本内部强制最小间隔（--delay，默认 31s），
遇到 429/5xx 会指数退避重试。所以「逐行读一页」大约要等 1~3 分钟，属于正常。

输出：默认把每行的回答打印成 `--- line k (y0-y1) ---` 分段；`--json` 输出结构化结果。
`--save-crops DIR` 会把实际发出去的裁切图存下来，便于人工核对「模型到底看到了什么」。
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ENDPOINT = "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions"
MODEL = "Qwen2.5-VL-72B-Instruct"
MAX_SIDE = 1600          # 单边上限；超过就等比缩小
MIN_INTERVAL = 31.0      # 两次请求的最小间隔（秒）——端点限速约 2 次/分钟
DEFAULT_DPI = 200

_last_request = 0.0      # 模块级：上次请求的时刻，用于全局限速


# --------------------------------------------------------------------------
# 读入：图 / PDF → PIL.Image
# --------------------------------------------------------------------------
def load_image(path: str, page: int = 1, dpi: int = DEFAULT_DPI):
    """把图片或 PDF 的第 page 页读成 PIL RGB 图。"""
    from PIL import Image

    if path.lower().endswith(".pdf"):
        if shutil.which("pdftoppm") is None:
            sys.exit("找不到 pdftoppm（poppler-utils），无法栅格化 PDF")
        with tempfile.TemporaryDirectory() as td:
            stem = os.path.join(td, "pg")
            r = subprocess.run(
                ["pdftoppm", "-r", str(dpi), "-f", str(page), "-l", str(page),
                 "-png", "-singlefile", path, stem],
                capture_output=True,
            )
            if r.returncode != 0:
                sys.exit(f"pdftoppm 失败：{r.stderr.decode('utf-8', 'ignore')[:300]}")
            return Image.open(stem + ".png").convert("RGB")
    return Image.open(path).convert("RGB")


def pdf_page_count(path: str) -> int:
    if shutil.which("pdfinfo") is None:
        return 1
    r = subprocess.run(["pdfinfo", path], capture_output=True)
    for line in r.stdout.decode("utf-8", "ignore").splitlines():
        if line.lower().startswith("pages:"):
            try:
                return int(line.split(":")[1].strip())
            except ValueError:
                break
    return 1


# --------------------------------------------------------------------------
# 行检测
# --------------------------------------------------------------------------
def detect_lines(img, gap_ratio: float = 0.008, ink_thresh: int = 200,
                 min_ink_ratio: float = 0.0015, max_h_ratio: float = 0.18):
    """把版面切成横向「行」带，返回 [(y0, y1), ...]（像素，含少量留白）。

    做法：按行统计墨迹像素数 → 找有墨的行 → 用间隙聚类成带。
    五线谱的 system 与简谱的一行数字都会各自聚成一个带；页眉、曲名等
    矮而零碎的带会被 max_h_ratio / 高度过滤掉大部分，但保留的可能性存在，
    所以建议先用 --list-lines 看一眼。
    """
    import numpy as np

    arr = np.asarray(img.convert("L"), dtype=np.uint8)
    h, w = arr.shape
    ink = arr < ink_thresh
    row_ink = ink.sum(axis=1)
    thresh = max(2, int(w * min_ink_ratio))
    has_ink = row_ink > thresh

    # 找连续墨迹段（允许 gap_ratio*h 的空隙，比如谱表行之间的空白）
    gap = max(4, int(h * gap_ratio))
    bands = []
    start = None
    blank = 0
    for y in range(h):
        if has_ink[y]:
            if start is None:
                start = y
            blank = 0
        else:
            if start is not None:
                blank += 1
                if blank > gap:
                    bands.append((start, y - blank))
                    start = None
                    blank = 0
    if start is not None:
        bands.append((start, h - 1))

    # 太矮的丢掉（噪点 / 孤立记号）
    bands = [(a, b) for a, b in bands if (b - a) >= max(8, int(h * 0.012))]

    # 很高的带在内部最大空白处再切开（一页两栏/两行贴太近的情况）
    out = []
    for a, b in bands:
        if (b - a) > h * max_h_ratio:
            sub = row_ink[a:b + 1]
            if len(sub) > 20:
                # 在带内找最"空"的一段作为切点
                mid_lo, mid_hi = int(len(sub) * 0.3), int(len(sub) * 0.7)
                if mid_hi > mid_lo:
                    k = a + mid_lo + int(np.argmin(sub[mid_lo:mid_hi]))
                    out.append((a, k))
                    out.append((k + 1, b))
                    continue
        out.append((a, b))

    # 上下各留一点余量，免得把加线/减时线/歌词切掉
    pad = max(6, int(h * 0.006))
    return [(max(0, a - pad), min(h - 1, b + pad)) for a, b in out]


def crop_band(img, band, side_pad_ratio: float = 0.01, scale: float = 1.0,
              max_side: int = MAX_SIDE):
    """裁一条横带，等比缩放受 max_side 限制；scale>1 可额外放大（小字用）。"""
    from PIL import Image

    w, h = img.size
    y0, y1 = band
    x0 = int(w * side_pad_ratio)
    x1 = w - x0
    piece = img.crop((x0, y0, x1, y1))

    pw, ph = piece.size
    factor = min(1.0, max_side / max(pw, ph)) * max(scale, 0.05)
    if abs(factor - 1.0) > 0.01:
        piece = piece.resize((max(1, int(pw * factor)), max(1, int(ph * factor))),
                             Image.LANCZOS)
    return piece


def to_jpeg_bytes(piece, quality: int = 92) -> bytes:
    buf = io.BytesIO()
    piece.save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


# --------------------------------------------------------------------------
# 请求
# --------------------------------------------------------------------------
def _throttle(delay: float):
    global _last_request
    wait = delay - (time.time() - _last_request)
    if wait > 0:
        print(f"  …限速等待 {wait:.0f}s", file=sys.stderr, flush=True)
        time.sleep(wait)
    _last_request = time.time()


def ask_image(img_bytes: bytes, prompt: str, mime: str = "image/jpeg",
              max_tokens: int = 900, model: str = MODEL, delay: float = MIN_INTERVAL,
              retries: int = 4) -> str:
    """发一张图 + 一段话。内部处理限速与 429/5xx 退避。"""
    b64 = base64.b64encode(img_bytes).decode()
    body = {"model": model, "max_tokens": max_tokens, "temperature": 0,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}]}]}
    payload = json.dumps(body).encode()

    last_err = None
    for attempt in range(retries):
        _throttle(delay)
        req = urllib.request.Request(ENDPOINT, data=payload,
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                d = json.load(r)
            return d["choices"][0]["message"]["content"]
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "ignore")[:200]
            last_err = f"HTTP {e.code}: {detail}"
            if e.code in (429, 500, 502, 503, 504):
                back = delay * (2 ** attempt)
                print(f"  ! {e.code}，{back:.0f}s 后重试（{attempt + 1}/{retries}）",
                      file=sys.stderr, flush=True)
                time.sleep(back)
                continue
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            last_err = str(e)
            back = delay * (2 ** attempt)
            print(f"  ! {type(e).__name__}，{back:.0f}s 后重试（{attempt + 1}/{retries}）",
                  file=sys.stderr, flush=True)
            time.sleep(back)
    raise RuntimeError(f"请求失败（已重试 {retries} 次）：{last_err}")


def ask(path: str, prompt: str, max_tokens: int = 900, model: str = MODEL,
        delay: float = MIN_INTERVAL, dpi: int = DEFAULT_DPI) -> str:
    """整图提问（兼容旧接口）。大图自动缩到 MAX_SIDE。"""
    img = load_image(path, dpi=dpi)
    piece = crop_band(img, (0, img.size[1] - 1), side_pad_ratio=0.0)
    return ask_image(to_jpeg_bytes(piece), prompt, max_tokens=max_tokens,
                     model=model, delay=delay)


# --------------------------------------------------------------------------
# 命令行
# --------------------------------------------------------------------------
def parse_lines_spec(spec: str, n: int) -> list[int]:
    """'all' / '1-3' / '2' / '1,4,5' → 0-based 索引列表"""
    if spec.strip().lower() == "all":
        return list(range(n))
    idx = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            idx.extend(range(int(a), int(b) + 1))
        else:
            idx.append(int(part))
    return [i - 1 for i in idx if 1 <= i <= n]


def main(argv=None):
    ap = argparse.ArgumentParser(description="读乐谱图/PDF（支持按行裁剪逐行读）")
    ap.add_argument("path", help="图片或 PDF")
    ap.add_argument("prompt", nargs="?", default=None, help="提问内容（旧用法：整图提问）")
    ap.add_argument("--prompt", dest="prompt_opt", default=None, help="提问内容（同位置参数）")
    ap.add_argument("--page", default="1", help="PDF 页码：1 / 1-4 / all（默认 1）")
    ap.add_argument("--dpi", type=int, default=DEFAULT_DPI)
    ap.add_argument("--lines", default=None,
                    help="要读的行：all / 1-3 / 2,4（从 1 开始）。给了就逐行读")
    ap.add_argument("--list-lines", action="store_true", help="只列检测到的行，不发请求")
    ap.add_argument("--crop", default=None, help="手工裁一条带：y0,y1（像素）")
    ap.add_argument("--scale", type=float, default=1.0, help="裁切后额外放大倍数")
    ap.add_argument("--max-side", type=int, default=MAX_SIDE)
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--max-tokens", type=int, default=900)
    ap.add_argument("--delay", type=float, default=MIN_INTERVAL,
                    help="两次请求最小间隔秒数（默认 31）")
    ap.add_argument("--save-crops", default=None, help="把发出的裁切图存到这个目录")
    ap.add_argument("--json", action="store_true", help="结构化输出")
    args = ap.parse_args(argv)

    prompt = args.prompt_opt or args.prompt

    # 页码展开
    pages: list[int]
    if args.path.lower().endswith(".pdf"):
        total = pdf_page_count(args.path)
        pl = args.page.strip().lower()
        if pl == "all":
            pages = list(range(1, total + 1))
        elif "-" in pl:
            a, b = pl.split("-", 1)
            pages = [p for p in range(int(a), int(b) + 1) if 1 <= p <= total]
        else:
            pages = [int(pl)]
    else:
        pages = [1]

    results = []
    for page in pages:
        img = load_image(args.path, page=page, dpi=args.dpi)
        bands = detect_lines(img)

        if args.list_lines or (args.lines is None and args.crop is None and prompt is None):
            print(f"[页 {page}] 尺寸 {img.size[0]}x{img.size[1]}，检测到 {len(bands)} 行：")
            for i, (a, b) in enumerate(bands, 1):
                print(f"  行 {i}: y={a}-{b}  高 {b - a}px")
            if args.list_lines:
                results.append({"page": page, "size": list(img.size), "lines": bands})
                continue

        # 待读的条带
        if args.crop:
            y0, y1 = (int(v) for v in args.crop.split(","))
            pieces = [((y0, y1), "manual")]
        elif args.lines:
            picks = parse_lines_spec(args.lines, len(bands))
            if not picks:
                sys.exit(f"--lines {args.lines!r} 没选中任何行（共 {len(bands)} 行）")
            pieces = [(bands[i], f"line{i + 1}") for i in picks]
        else:
            pieces = [((0, img.size[1] - 1), "full")]

        if prompt is None:
            sys.exit("需要提问内容（位置参数或 --prompt），或用 --list-lines 只看切分")

        if args.save_crops:
            os.makedirs(args.save_crops, exist_ok=True)

        for band, tag in pieces:
            piece = crop_band(img, band, scale=args.scale, max_side=args.max_side)
            data = to_jpeg_bytes(piece)
            label = f"p{page}-{tag}-y{band[0]}-{band[1]}"
            if args.save_crops:
                out = os.path.join(args.save_crops, label + ".jpg")
                open(out, "wb").write(data)
            print(f"--- 页 {page} {tag} y={band[0]}-{band[1]} "
                  f"→ {piece.size[0]}x{piece.size[1]} ({len(data) // 1024}KB) ---",
                  file=sys.stderr, flush=True)
            ans = ask_image(data, prompt, max_tokens=args.max_tokens,
                            model=args.model, delay=args.delay)
            results.append({"page": page, "tag": tag, "band": list(band),
                            "crop_size": list(piece.size), "answer": ans})
            if not args.json:
                print(ans)
                print()

    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
