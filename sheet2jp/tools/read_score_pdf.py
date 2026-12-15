#!/usr/bin/env python
"""从「有文字层」的简谱 PDF 里抽出音级序列，用来和程序生成的谱做对照。

原理：`pdftotext -layout` 能把 PDF 里的文字按版面位置读出来。简谱的数字（0–7）
如果是文字层（Word/WPS/LilyPond 打字排的、或任何未转曲的 PDF），就能直接读；
扫描件或字体转曲过的 PDF 读不出来（会得到空文本）。

抽出来的信息里，**音级序列是可靠的**；八度点、减时线/增时线、小节线不一定能保住，
所以只拿它比音高，不比节奏。

用法：
  python tools/read_score_pdf.py 谱.pdf                 # 打印抽取结果
  python tools/read_score_pdf.py 谱.pdf --json          # 输出 json
  python tools/read_score_pdf.py 谱.pdf --compare 我们的.pdf   # 两谱音级对比
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from difflib import SequenceMatcher

CJK = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
# 简谱：可选升降号 + 0-7，后面可能跟八度点/横线/附点
TOKEN = re.compile(r"([#b]?)([0-7])")


def pdf_text(path: str) -> str:
    if shutil.which("pdftotext") is None:
        sys.exit("找不到 pdftotext（poppler-utils）")
    out = subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True)
    if out.returncode != 0:
        sys.exit(f"pdftotext 失败：{out.stderr.decode('utf-8', 'ignore')[:200]}")
    return out.stdout.decode("utf-8", "ignore")


def looks_like_score_line(line: str) -> bool:
    """谱行：数字多、汉字少、以音符为主体"""
    digits = len(re.findall(r"[0-7]", line))
    han = len(CJK.findall(line))
    if digits < 4:
        return False
    return han == 0 and digits >= han * 3


def extract(path: str) -> dict:
    text = pdf_text(path)
    if not text.strip():
        return {"path": path, "ok": False, "reason": "PDF 没有文字层（扫描件或字体已转曲）", "lines": [], "tokens": []}
    raw_lines = [l.rstrip() for l in text.splitlines()]
    score_lines = [l.strip() for l in raw_lines if looks_like_score_line(l)]
    tokens: list[str] = []
    for line in score_lines:
        for acc, num in TOKEN.findall(line):
            tokens.append(f"{acc}{num}" if acc else num)
    # 拍号 / 调号（有几行就能读到几行）
    meters = sorted(set(re.findall(r"\b(\d{1,2})\s*/\s*(\d{1,2})\b", text)))
    keyline = [l.strip() for l in raw_lines if re.search(r"1\s*=", l)]
    return {
        "path": path,
        "ok": True,
        "lines": score_lines,
        "tokens": tokens,
        "meters": [f"{a}/{b}" for a, b in meters],
        "keyhint": keyline[:3],
        "chars": len(text),
    }


def compare(a: dict, b: dict) -> dict:
    ta = [t for t in a["tokens"] if t and not t.endswith("0")]
    tb = [t for t in b["tokens"] if t and not t.endswith("0")]
    sm = SequenceMatcher(a=ta, b=tb, autojunk=False)
    matched = sum(m.size for m in sm.get_matching_blocks())
    return {
        "a_count": len(ta),
        "b_count": len(tb),
        "matched": matched,
        "ratio_of_a": matched / max(1, len(ta)),
        "ratio_of_b": matched / max(1, len(tb)),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="读简谱 PDF 的文字层，抽取音级序列并与另一份谱对比")
    ap.add_argument("pdf", nargs="?", help="要读的 PDF")
    ap.add_argument("--compare", help="另一份 PDF（通常是程序生成的），按音级序列对齐比较")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--max-lines", type=int, default=8)
    args = ap.parse_args(argv)
    if not args.pdf:
        ap.print_help()
        return 1

    a = extract(args.pdf)
    if args.json:
        print(json.dumps(a if not args.compare else {"a": a, "compare": compare(a, extract(args.compare))},
                         ensure_ascii=False, indent=1))
        return 0 if a["ok"] else 2
    if not a["ok"]:
        print(f"❌ {a['reason']}")
        return 2
    print(f"文件 {a['path']}")
    print(f"  可读字符 {a['chars']}，识别出谱行 {len(a['lines'])} 行，音级 {len(a['tokens'])} 个")
    if a["meters"]:
        print(f"  出现的拍号：{', '.join(a['meters'][:6])}")
    if a["keyhint"]:
        print(f"  调号提示：{' | '.join(a['keyhint'])[:80]}")
    print("  前几行：")
    for line in a["lines"][:args.max_lines]:
        print(f"    {line[:78]}")
    if args.compare:
        b = extract(args.compare)
        if not b["ok"]:
            print(f"❌ 对比文件不可读：{b['reason']}")
            return 2
        r = compare(a, b)
        print(f"\n与 {b['path']} 按音级序列对齐：")
        print(f"  参考 {r['a_count']} 音 / 生成 {r['b_count']} 音，匹配 {r['matched']}"
              f"（占参考 {100 * r['ratio_of_a']:.1f}%，占生成 {100 * r['ratio_of_b']:.1f}%）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
