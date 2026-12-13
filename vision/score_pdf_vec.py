#!/usr/bin/env python3
"""从**矢量**五线谱 PDF 里直接抽出音符（几何法，确定性，不用视觉模型）。

背景 / 为什么需要它
------------------
`凰華.pdf` 是 PDFKit 排的矢量谱：音符不是文字，pdftotext / pdfminer 只能拿到
「Piano」「5」「10」这些页面文字，谱号和符头全都是**几何图形**。
但几何是精确的：符头是统一尺寸的填充路径，y 坐标严格量化到「半个谱间距」，
所以按「第几线 / 第几间」换算出来的音级是 100% 确定的 —— 比任何视觉模型都可靠。
（实测：抽出的前 17 个音与 SheetSage2 的 melody_full.lab 逐音完全相同。）

对**扫描件 / 转曲图**它无能为力（没有矢量几何可读）——那种情况用同目录的
`read_score.py`（走视觉模型，需按行裁剪）。

版面结构（凰華.pdf 实测）
----------------------
  * 谱线：stroke、h≈0、w>10 的水平线；间距 s≈4.53pt；每 5 条一组 = 一个谱表
  * 钢琴大谱表：每系统两行（上高音、下低音）；系统起点有竖直括线
  * 小节线：比符干粗的竖直笔画（stroke-width≈0.68，符干≈0.45），向下连到低音谱表
  * 符头：填充、on-curve bbox≈5.7×4.8（空心符头 4.6×5.9 等变体）
  * 变音记号**不是**小方块：那三个竖直堆叠的 S 形小路径是**琶音记号**，
    别当成升号（这条是踩过的坑，见 README）

用法
----
  python3 score_pdf_vec.py 谱.pdf                      # 打印每系统音符与音级
  python3 score_pdf_vec.py 谱.pdf --tsv notes.tsv     # 导出（供 compare_melody.py 用）
  python3 score_pdf_vec.py 谱.pdf --json              # 结构化
  python3 score_pdf_vec.py 谱.pdf --list-keys         # 只看每页每谱表识别到的调号
  python3 score_pdf_vec.py 谱.pdf --list-staves       # 只看谱表切分对不对
  python3 score_pdf_vec.py 谱.pdf --sharps F,C        # 强制指定调号（默认自动识别）

调号是**几何图形**，必须按谱表识别（2026-10-22 补）
------------------------------------------------
早期版本把调号当手动参数（`--sharps/--flats`），默认「全自然音」，于是 `凰華.pdf`
第 2 页第 5 行起的转调被整段读成了 C 大调 —— 对账一致率因此停在 61.4%。

调号在这个 PDF 里同样是精确的几何：
  * 升号 ♯ 3.57 × 12.57pt，降号 ♭ 2.84 × 12.72pt（谱间距 s=4.5pt）
  * 调号内相邻两个记号横向间距 ≈ 一个谱间距；行内临时记号贴在符头左侧 4~5pt
  * 谱号 4.53 × 33~42pt；琶音/装饰 2.03 × 3.59pt（**149 个，别当升号**）

判据：某谱表范围内、位于第一个符头左边 8pt 之外、x 间隔≈s 的那一串 ♯/♭ 即调号；
靠符头 7pt 以内的算行内临时记号（只作用于紧邻的那个音）。
识别出 `♯FCGD` = E 大调后，凰华的对账一致率 **61.4% → 81.1%**，
且与模型 `key.lab` 的 `C:major → E:major @131.1s` 互相印证。
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

# ------------------------------------------------------------------ SVG 路径解析
TOK = re.compile(r"([MmLlHhVvCcSsQqTtAaZz])|(-?\d*\.?\d+(?:[eE][-+]?\d+)?)")

LETTERS = "CDEFGAB"
LETTER_SEMI = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def parse_path(d: str):
    """返回 (all_pts, oncurve_pts)，绝对坐标（相对命令已累加）"""
    toks = TOK.findall(d)
    i = 0
    cur = None
    x = y = 0.0
    sx = sy = 0.0
    allp: list[tuple[float, float]] = []
    onp: list[tuple[float, float]] = []

    def num():
        nonlocal i
        v = float(toks[i][1])
        i += 1
        return v

    while i < len(toks):
        c = toks[i][0]
        if c:
            cur = c
            i += 1
            if cur in "Zz":
                x, y = sx, sy
                onp.append((x, y))
                allp.append((x, y))
            continue
        if cur in "Mm":
            a, b = num(), num()
            if cur == "m":
                x += a
                y += b
            else:
                x, y = a, b
            sx, sy = x, y
            onp.append((x, y))
            allp.append((x, y))
            cur = "L" if cur == "M" else "l"
        elif cur in "Ll":
            a, b = num(), num()
            if cur == "l":
                x += a
                y += b
            else:
                x, y = a, b
            onp.append((x, y))
            allp.append((x, y))
        elif cur in "Hh":
            a = num()
            x = x + a if cur == "h" else a
            onp.append((x, y))
            allp.append((x, y))
        elif cur in "Vv":
            a = num()
            y = y + a if cur == "v" else a
            onp.append((x, y))
            allp.append((x, y))
        elif cur in "Cc":
            pts = [(num(), num()) for _ in range(3)]
            if cur == "c":
                pts = [(x + a, y + b) for a, b in pts]
            allp.extend(pts)
            onp.append(pts[-1])
            x, y = pts[-1]
        elif cur in "SsQq":
            pts = [(num(), num()) for _ in range(2)]
            if cur in "s":
                pts = [(x + a, y + b) for a, b in pts]
            allp.extend(pts)
            onp.append(pts[-1])
            x, y = pts[-1]
        elif cur in "Aa":
            v = [num() for _ in range(7)]
            if cur == "a":
                x += v[5]
                y += v[6]
            else:
                x, y = v[5], v[6]
            onp.append((x, y))
            allp.append((x, y))
        else:
            i += 1
    return allp, onp


def parse_transform(t: str):
    m = re.search(r"matrix\(\s*([-\d.eE]+)[,\s]+([-\d.eE]+)[,\s]+([-\d.eE]+)[,\s]+"
                  r"([-\d.eE]+)[,\s]+([-\d.eE]+)[,\s]+([-\d.eE]+)\s*\)", t)
    return tuple(float(v) for v in m.groups()) if m else (1, 0, 0, 1, 0, 0)


def apply_matrix(m, pts):
    a, b, c, d, e, f = m
    return [(a * px + c * py + e, b * px + d * py + f) for px, py in pts]


def bbox(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def load_svg(path: str | Path):
    """解析 SVG 里所有 <path>（跳过 <defs> 里的字形定义）。坐标已换到页面 pt。"""
    src = Path(path).read_text(encoding="utf-8", errors="ignore")
    body = src.split("</defs>", 1)[1] if "</defs>" in src else src
    out = []
    for raw in re.findall(r"<path\b[^>]*>", body):
        dm = re.search(r'\sd="([^"]*)"', raw)
        if not dm:
            continue
        tm = re.search(r'transform="([^"]*)"', raw)
        m = parse_transform(tm.group(1)) if tm else (1, 0, 0, 1, 0, 0)
        fill = re.search(r'fill="([^"]*)"', raw)
        stroke = re.search(r'stroke="([^"]*)"', raw)
        sw = re.search(r'stroke-width="([^"]*)"', raw)
        allp, onp = parse_path(dm.group(1))
        if not allp:
            continue
        ap = apply_matrix(m, allp)
        op = apply_matrix(m, onp) if onp else ap
        bx = bbox(ap)
        ob = bbox(op)
        out.append(dict(
            ox0=ob[0], oy0=ob[1], ox1=ob[2], oy1=ob[3],
            ow=ob[2] - ob[0], oh=ob[3] - ob[1],
            fill=fill.group(1) if fill else "none",
            stroke=stroke.group(1) if stroke else "none",
            sw=float(sw.group(1)) * m[0] if sw else 0.0,
        ))
    return out


# ------------------------------------------------------------------ 版面识别
def detect_staves(paths, min_w=10.0, h_tol=0.6):
    """找五线谱表：宽而扁的水平线，间距一致，5 条一组"""
    rules = [p for p in paths if p["fill"] == "none" and p["oh"] < h_tol and p["ow"] > min_w]
    by_y = defaultdict(list)
    for p in rules:
        by_y[round((p["oy0"] + p["oy1"]) / 2, 1)].append(p)
    ys = sorted(by_y)
    if len(ys) < 5:
        return []
    gaps = [b - a for a, b in zip(ys, ys[1:])]
    gaps = sorted(g for g in gaps if 2.0 < g < 12.0)
    if not gaps:
        return []
    s = gaps[len(gaps) // 2]

    groups = []
    group = [ys[0]]
    for y in ys[1:]:
        if abs((y - group[-1]) - s) < s * 0.25:
            group.append(y)
        else:
            if len(group) >= 5:
                groups.append(group)
            group = [y]
    if len(group) >= 5:
        groups.append(group)

    out = []
    for g in groups:
        top5 = g[:5]
        segs = [p for y in top5 for p in by_y[round(y, 1)]]
        out.append(dict(y_top=top5[0], y_bottom=top5[-1], s=s,
                        x0=min(p["ox0"] for p in segs),
                        x1=max(p["ox1"] for p in segs)))
    return out


def is_notehead(p) -> bool:
    """符头：填充 + on-curve bbox 落在符头尺寸区间"""
    return p["fill"] != "none" and 3.0 <= p["ow"] <= 8.5 and 2.1 <= p["oh"] <= 6.6


# ------------------------------------------------------------------ 变化音记号
# 实测尺寸（凰華.pdf，谱间距 s=4.5pt）：
#   升号 ♯  3.57 x 12.57      降号 ♭  2.84 x 12.72
#   谱号     4.53 x 33~42     琶音/装饰 2.03 x 3.59（149 个，别当符头也别当升号）
#   还原号在这个 PDF 里不单独出现（用降号异名代替），所以只认 ♯ / ♭。
GLYPH_SHARP = (3.2, 3.95, 10.5, 14.0)   # (w_min, w_max, h_min, h_max)
GLYPH_FLAT = (2.5, 3.15, 10.5, 14.0)
GLYPH_CLEF_MAX_W = 5.2
GLYPH_CLEF_MIN_H = 24.0


def classify_glyph(p) -> str:
    """把「填充但不像符头」的小图形分类：sharp / flat / clef / other"""
    w, h = p["ow"], p["oh"]
    if GLYPH_SHARP[0] <= w <= GLYPH_SHARP[1] and GLYPH_SHARP[2] <= h <= GLYPH_SHARP[3]:
        return "sharp"
    if GLYPH_FLAT[0] <= w <= GLYPH_FLAT[1] and GLYPH_FLAT[2] <= h <= GLYPH_FLAT[3]:
        return "flat"
    if w <= GLYPH_CLEF_MAX_W and h >= GLYPH_CLEF_MIN_H:
        return "clef"
    return "other"


def staff_of_y(cy: float, st) -> bool:
    """y 中心是否落在谱表（含加线区）内"""
    s = st["s"]
    return st["y_top"] - 4.5 * s <= cy <= st["y_bottom"] + 4.5 * s


def glyph_diatonic(p, st, clef: str) -> tuple[str, int]:
    """变化音记号所在的音位（五线谱位置 → 音名），用来判断它升降的是哪个音"""
    s = st["s"]
    cy = (p["oy0"] + p["oy1"]) / 2
    step = int(round((st["y_bottom"] - cy) / (s / 2)))
    dia = CLEF_BASE[clef] + step
    return diatonic_name(dia), dia


def detect_key_signature(paths, st, clef: str, first_head_x: float | None,
                         s: float) -> tuple[list[str], list[str], list[dict]]:
    """识别某谱表左端的调号。

    做法：取谱表范围内的 ♯/♭ 记号，按 x 排序，取「从最左开始、x 间隔≈谱间距、
    且都在第一个符头左边 8pt 之外」的那一串 —— 那是调号；其余的是行内临时记号。

    返回 (升号音名字母表, 降号音名字母表, 明细)
    """
    cand = []
    for p in paths:
        kind = classify_glyph(p)
        if kind not in ("sharp", "flat"):
            continue
        cy = (p["oy0"] + p["oy1"]) / 2
        if not staff_of_y(cy, st):
            continue
        if first_head_x is not None and p["ox0"] > first_head_x - 8:
            continue          # 靠符头太近 → 行内临时记号
        cand.append((p["ox0"], kind, p))
    cand.sort()
    key_glyphs = []
    for x, kind, p in cand:
        if not key_glyphs:
            key_glyphs.append((x, kind, p))
            continue
        last_x = key_glyphs[-1][0]
        if abs((x - last_x) - s) <= s * 0.35:      # 调号内相邻记号间距 = 一个谱间距
            key_glyphs.append((x, kind, p))
        else:
            break
    sharps, flats, detail = [], [], []
    for x, kind, p in key_glyphs:
        name, dia = glyph_diatonic(p, st, clef)
        letter = name[0]
        if kind == "sharp":
            sharps.append(letter)
        else:
            flats.append(letter)
        detail.append(dict(x=round(x, 2), kind=kind, letter=letter, dname=name))
    return sharps, flats, detail


def detect_inline_accidentals(paths, st, clef: str, heads) -> dict[int, int]:
    """行内临时记号：贴着符头左侧（<7pt）的 ♯/♭ → {符头 id: +1/-1}"""
    out = {}
    for p in paths:
        kind = classify_glyph(p)
        if kind not in ("sharp", "flat"):
            continue
        cy = (p["oy0"] + p["oy1"]) / 2
        if not staff_of_y(cy, st):
            continue
        best = None
        for h in heads:
            dx = h["ox0"] - p["ox0"]
            if 0 < dx < 7 and abs((h["oy0"] + h["oy1"]) / 2 - cy) < 2.6:
                if best is None or dx < best[0]:
                    best = (dx, id(h))
        if best is not None:
            out[best[1]] = 1 if kind == "sharp" else -1
    return out


def detect_barlines(paths, staves):
    """小节线：比符干粗的竖直笔画（靠 stroke-width 区分），按系统归属"""
    vert = [p for p in paths
            if p["fill"] == "none" and p["ow"] < 1.2 and p["oh"] > 12]
    if not vert:
        return {}
    # 符干 stroke-width 实测 0.45，小节线 0.68 —— 取两者中间做阈值
    widths = sorted(p["sw"] for p in vert)
    thick = widths[len(widths) // 2] * 1.3
    bars = defaultdict(list)
    for st in staves:
        for p in vert:
            if p["sw"] >= thick and st["y_top"] - 2 <= p["oy0"] <= st["y_bottom"] + 2:
                bars[id(st)].append(round(p["ox0"], 2))
    return {k: sorted(set(v)) for k, v in bars.items()}


def diatonic_name(idx: int) -> str:
    return f"{LETTERS[idx % 7]}{idx // 7}"


def diatonic_midi(idx: int, alter: int = 0) -> int:
    return 12 * (idx // 7 + 1) + LETTER_SEMI[LETTERS[idx % 7]] + alter


# 每种谱表「最下线」对应的全音阶编号：高音谱表最下线 E4=30，低音谱表最下线 G2=18
CLEF_BASE = {"treble": 30, "bass": 18}


def extract_page(svg_path, clefs=None, sharps=(), flats=(), auto_key=True):
    """抽一页 → (notes, staves, barlines, keys)

    每个音符：page/system/staff/x/y/dia/dname/midi/measure
    调号与小节内的临时记号都按**谱表**分别识别（凰華 第 2 页第 5 行起转 4 个升号，
    早期版本一律当自然音，等于把后面整段读错了调）。
    """
    paths = load_svg(svg_path)
    staves = detect_staves(paths)
    if not staves:
        return [], [], {}, []
    s = staves[0]["s"]
    bars = detect_barlines(paths, staves)
    heads = [p for p in paths if is_notehead(p)]

    # ---- 第一遍：每个符头归到哪个谱表
    head_staff: dict[int, int] = {}
    for nh in heads:
        cy = (nh["oy0"] + nh["oy1"]) / 2
        best = None
        for i, st in enumerate(staves):
            if staff_of_y(cy, st):
                d = 0.0 if st["y_top"] <= cy <= st["y_bottom"] else min(
                    abs(cy - st["y_top"]), abs(cy - st["y_bottom"]))
                if best is None or d < best[0]:
                    best = (d, i)
        if best is not None:
            head_staff[id(nh)] = best[1]

    def clef_of(si: int) -> str:
        # 每系统上面的谱表是高音谱号，下面的是低音谱号（钢琴大谱表）
        c = "treble" if si % 2 == 0 else "bass"
        if clefs and si < len(clefs):
            c = clefs[si]
        return c

    # ---- 第二遍：每谱表的调号 + 行内临时记号
    staff_keys: dict[int, tuple[list[str], list[str]]] = {}
    key_report: list[dict] = []
    for si, st in enumerate(staves):
        mine = [h for h in heads if head_staff.get(id(h)) == si]
        first_x = min((h["ox0"] for h in mine), default=None)
        c = clef_of(si)
        if auto_key:
            ks, kf, detail = detect_key_signature(paths, st, c, first_x, s)
        else:
            ks, kf, detail = list(sharps), list(flats), []
        staff_keys[si] = (ks, kf)
        key_report.append(dict(staff=si, clef=c, sharps=ks, flats=kf, glyphs=detail,
                               first_head_x=round(first_x, 2) if first_x is not None else None))

    # ---- 第三遍：出音符
    notes = []
    for si, st in enumerate(staves):
        c = clef_of(si)
        ks, kf = staff_keys[si]
        sharp_set = {x.upper() for x in ks}
        flat_set = {x.upper() for x in kf}
        mine = [h for h in heads if head_staff.get(id(h)) == si]
        inline = detect_inline_accidentals(paths, st, c, mine)

        for nh in mine:
            cy = (nh["oy0"] + nh["oy1"]) / 2
            step = int(round((st["y_bottom"] - cy) / (s / 2)))
            dia = CLEF_BASE[c] + step
            letter = LETTERS[dia % 7]
            if letter in sharp_set:
                alter = 1
            elif letter in flat_set:
                alter = -1
            else:
                alter = 0
            inl = inline.get(id(nh))
            if inl is not None:
                alter = inl
            edges = [st["x0"]] + bars.get(id(st), []) + [st["x1"] + 1]
            edges = sorted(set(edges))
            measure = 1
            for k in range(len(edges) - 1):
                if edges[k] <= nh["ox0"] < edges[k + 1]:
                    measure = k + 1
                    break
            notes.append(dict(
                staff=si, system=si // 2 + 1, clef=c,
                x=round((nh["ox0"] + nh["ox1"]) / 2, 3), y=round(cy, 3),
                step=step, dia=dia, dname=diatonic_name(dia),
                alter=alter, key_alter=(1 if letter in sharp_set else -1 if letter in flat_set else 0),
                inline_alter=inl if inl is not None else 0,
                midi=diatonic_midi(dia, alter),
                measure=measure,
            ))
    notes.sort(key=lambda n: (n["staff"], n["x"]))
    return notes, staves, bars, key_report


def melody(notes, staff: int, chord_tol: float = 2.6):
    """某谱表的**最上声部**：同一个 x 上的和音只留最高音。

    注意：这是「右手最上面那个音」，在钢琴改编谱里它大多数时候是唱的主旋律，
    但加花/华彩小节里会混进钢琴的装饰音 —— 对账时要允许这种差异。
    """
    sel = sorted((n for n in notes if n["staff"] == staff), key=lambda n: n["x"])
    out = []
    for n in sel:
        if out and abs(n["x"] - out[-1]["x"]) <= chord_tol:
            if n["dia"] > out[-1]["dia"]:
                out[-1] = n
        else:
            out.append(n)
    return out


def pdf_to_svg(pdf: str, page: int, workdir: Path) -> Path:
    if shutil.which("pdftocairo") is None:
        sys.exit("找不到 pdftocairo（poppler-utils），无法把 PDF 转成矢量 SVG")
    out = workdir / f"p{page}.svg"
    r = subprocess.run(["pdftocairo", "-svg", "-f", str(page), "-l", str(page), pdf, str(out)],
                       capture_output=True)
    if r.returncode != 0 or not out.exists():
        sys.exit(f"pdftocairo 失败：{r.stderr.decode('utf-8', 'ignore')[:300]}")
    return out


def pdf_pages(pdf: str) -> int:
    if shutil.which("pdfinfo") is None:
        return 1
    r = subprocess.run(["pdfinfo", pdf], capture_output=True)
    for line in r.stdout.decode("utf-8", "ignore").splitlines():
        if line.lower().startswith("pages:"):
            try:
                return int(line.split(":")[1].strip())
            except ValueError:
                break
    return 1


def main(argv=None):
    ap = argparse.ArgumentParser(description="从矢量五线谱 PDF 抽音符（几何法）")
    ap.add_argument("pdf")
    ap.add_argument("--pages", default="all", help="all / 1 / 1-4")
    ap.add_argument("--sharps", default="", help="强制指定调号里的升号字母，逗号分隔，如 F,C（默认自动识别）")
    ap.add_argument("--flats", default="", help="强制指定调号里的降号字母，逗号分隔，如 B,E（默认自动识别）")
    ap.add_argument("--no-auto-key", dest="auto_key", action="store_false",
                    help="关掉调号自动识别（只用 --sharps/--flats）")
    ap.add_argument("--list-keys", action="store_true", help="只打印每页每谱表识别到的调号")
    ap.add_argument("--staff", type=int, default=None,
                    help="只导出某个谱表的最上声部（0=第一系统高音谱表）")
    ap.add_argument("--tsv", default=None, help="导出 TSV 到该路径")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--list-staves", action="store_true")
    args = ap.parse_args(argv)

    total = pdf_pages(args.pdf)
    pl = args.pages.strip().lower()
    if pl == "all":
        pages = list(range(1, total + 1))
    elif "-" in pl:
        a, b = pl.split("-", 1)
        pages = [p for p in range(int(a), int(b) + 1) if 1 <= p <= total]
    else:
        pages = [int(pl)]

    sharps = [x for x in re.split(r"[,\s]+", args.sharps) if x]
    flats = [x for x in re.split(r"[,\s]+", args.flats) if x]
    auto_key = args.auto_key and not (sharps or flats)

    rows = []
    with tempfile.TemporaryDirectory() as td:
        wd = Path(td)
        for page in pages:
            notes, staves, bars, keyrep = extract_page(
                pdf_to_svg(args.pdf, page, wd),
                sharps=sharps, flats=flats, auto_key=auto_key)
            if args.list_staves:
                print(f"[页 {page}] 谱表 {len(staves)} 个，符头 {len(notes)} 个，"
                      f"间距 s={staves[0]['s']:.2f}" if staves else f"[页 {page}] 没找到谱表")
                for i, st in enumerate(staves):
                    n = sum(1 for x in notes if x["staff"] == i)
                    print(f"   staff{i:2d} y {st['y_top']:7.2f}~{st['y_bottom']:7.2f} "
                          f"x {st['x0']:6.1f}~{st['x1']:6.1f} 符头={n}")
                continue
            if args.list_keys:
                print(f"[页 {page}]")
                for k in keyrep:
                    desc = ("♯" + "".join(k["sharps"])) if k["sharps"] else (
                        ("♭" + "".join(k["flats"])) if k["flats"] else "无调号(=C/Am)")
                    print(f"   staff{k['staff']:2d} ({k['clef']:6s}) 调号 {desc}"
                          f"  首个符头 x={k['first_head_x']}")
                continue
            for n in notes:
                n2 = dict(n, page=page)
                rows.append(n2)

    if args.list_staves or args.list_keys:
        return 0

    if args.staff is not None:
        rows = melody(rows, args.staff)
    else:
        # 默认：每个系统的高音谱表取最上声部，按 页→系统→x 排
        out = []
        keys = sorted({(r["page"], r["system"]) for r in rows})
        for page, syst in keys:
            sub = [r for r in rows if r["page"] == page and r["system"] == syst]
            top_staff = min(r["staff"] for r in sub)
            out.extend(melody(sub, top_staff))
        rows = out

    rows.sort(key=lambda r: (r["page"], r["system"], r["x"]))

    if args.tsv:
        lines = ["page\tsystem\tmeasure\tx\tdname\tmidi\tdia"]
        for r in rows:
            lines.append(f"{r['page']}\t{r['system']}\t{r['measure']}\t{r['x']}\t"
                         f"{r['dname']}\t{r['midi']}\t{r['dia']}")
        Path(args.tsv).write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"导出 {len(rows)} 个音 → {args.tsv}")

    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    elif not args.tsv:
        cur = None
        for r in rows:
            k = (r["page"], r["system"])
            if k != cur:
                print(f"\n=== 第 {r['page']} 页 系统 {r['system']} ===")
                cur = k
            print(f"  小节{r['measure']:2d} x={r['x']:7.2f} {r['dname']:4s} ({r['midi']:3d})")
        print(f"\n合计 {len(rows)} 个音")
    return 0


if __name__ == "__main__":
    sys.exit(main())
