#!/usr/bin/env python3
"""生成可人工修改的 `kana.lab`：日文歌词里每个汉字段的读音（汉字 → 假名）。

为什么要有这个文件
------------------
日文简谱的歌词槽写假名、原汉字用小字挂在假名上方（`@down({よ}, @text("横"))`）。
`.lrc` 自己写了括号注音（`横顔(よこがお)`）就直接用；没写的只能翻译。翻译不可能全对
（实测 304 个有括号基准的汉字段，UniDic 完全一致 86.8%；错的多是歌词特读：空→そら、
私→わたくし、紅→くれない），所以结果落成 `kana.lab` 让人改，而不是每次现算。

格式（与 `src/lyrics.ts` 的 `parseKanaLab` 对齐）
------------------------------------------------
    # 横顔を見てた
    [01:27.47] よこがお み

时间戳与 `.lrc` 完全相同；后面按**汉字段出现顺序**给读音，一个字段一个、空格分隔。
括号注音优先，lab 只补缺的；所以每个汉字段都要写（有括号的照抄括号读音，位置才对得上）。
没有汉字、或有一字段翻不出假名的行不写（那种行 parseLrc 会退回汉字槽，不会错位）。

用法（需要 tifa 环境：fugashi + UniDic）
    ~/miniconda3/envs/tifa/bin/python tools/lrc-kana.py            # 只读统计
    ~/miniconda3/envs/tifa/bin/python tools/lrc-kana.py --write    # 写 <歌>/kana.lab
    ... --only 横顔 [--only ...]   只处理歌名含关键词的歌；--force 覆盖已存在的 kana.lab
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

from fugashi import Tagger

DEFAULT_ROOT = (Path(os.environ["SHEETSAGE2_OUT_ROOT"]) if os.environ.get("SHEETSAGE2_OUT_ROOT")
                else (Path(os.environ["SHEET2JP_AI_ROOT"]) / "outputs" / "audio" / "sheetsage2"
                      if os.environ.get("SHEET2JP_AI_ROOT") else None))

KANA = re.compile(r"[ぁ-んァ-ヶ]")
KANJI = re.compile(r"[\u3400-\u9fff々]")
MORA = re.compile(r"[ぁ-んァ-ヶー]")
SMALL = re.compile(r"[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]")
TIME = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\]")
WORD_TAG = re.compile(r"<\d+:\d+(?:\.\d+)?>")
BRACKET = re.compile(r"\[[^\]]*\]")
SEP = re.compile(r"[,，]")

tagger = Tagger()


def hira(s: str) -> str:
    out = []
    for c in s:
        o = ord(c)
        out.append(chr(o - 0x60) if 0x30A1 <= o <= 0x30F6 else c)
    return "".join(out)


def split_reading(surface: str, reading: str) -> list[str]:
    """一个词的读音摊到每个字上：假名是锚点，汉字段按 mora 从右往左补。"""
    chars = list(surface)
    k = list(hira(reading))
    n = len(chars)
    out = [""] * n
    i = j = 0
    while i < n:
        c = chars[i]
        if not KANJI.match(c):
            if j < len(k) and k[j] == c:
                out[i] = k[j]; j += 1
            elif SMALL.match(c) and j + 1 < len(k) and k[j + 1] == c:
                out[i] = "".join(k[j:j + 2]); j += 2
            else:
                out[i] = k[j] if j < len(k) else c
                if j < len(k):
                    j += 1
            i += 1
            continue
        g0 = i
        while i < n and KANJI.match(chars[i]):
            i += 1
        g = chars[g0:i]
        if i < n:
            anchor = chars[i]
            pos = next((q for q in range(j, len(k)) if k[q] == anchor), len(k))
            seg = k[j:pos]
        else:
            seg = k[j:]
        alloc = [1] * len(g)
        extra = max(0, len(seg) - len(g))
        for q in range(extra):
            alloc[len(g) - 1 - (q % len(g))] += 1
        p = 0
        for ci, a in enumerate(alloc):
            out[g0 + ci] = "".join(seg[p:p + a]); p += a
        j += len(seg)
    return out


def units_of(text: str):
    """原文 → [(kind, surface, supplied_reading)]；括号注音不进入 surface。

    与 `lyrics.ts` 的 `extractFurigana` 同一口径：只认紧挨括号的连续汉字、
    括号里必须全是假名；其余括号内容（翻译、(Instrumental)）直接丢掉。
    """
    units = []
    i = 0
    while i < len(text):
        if text[i] in "(（":
            close = text.find(")" if text[i] == "(" else "）", i + 1)
            i = len(text) if close < 0 else close + 1
            continue
        if KANJI.match(text[i]):
            j = i
            while j < len(text) and KANJI.match(text[j]):
                j += 1
            run = text[i:j]
            reading = None
            if j < len(text) and text[j] in "(（":
                close = text.find(")" if text[j] == "(" else "）", j + 1)
                if close >= 0:
                    cand = text[j + 1:close]
                    if cand.strip() and all(MORA.match(ch) or ch in "・、，, " for ch in cand):
                        reading = cand.strip()
                        j = close + 1
            units.append(("kanji", run, reading))
            i = j
        else:
            j = i
            while j < len(text) and not KANJI.match(text[j]) and text[j] not in "(（":
                j += 1
            if j == i:
                j += 1
            units.append(("other", text[i:j], None))
            i = j
    return units


def per_char_readings(units) -> list[tuple[str, str, str, str | None]]:
    """→ [(kind, surface, generated_reading, supplied_reading)]"""
    surface = "".join(u[1] for u in units)
    per_char = [""] * len(surface)
    off = 0
    for w in tagger(surface):
        s = w.surface
        idx = surface.find(s, off)
        if idx < 0:
            continue
        off = idx
        kana = getattr(w.feature, "kana", None) or s
        parts = split_reading(s, kana) if KANJI.search(s) else list(s)
        if len(parts) != len(s):
            parts = (parts + [""] * len(s))[:len(s)]
        for q, p in enumerate(parts):
            per_char[off + q] = p
        off += len(s)
    out = []
    pos = 0
    for kind, surf, supplied in units:
        gen = hira("".join(per_char[pos:pos + len(surf)]))
        out.append((kind, surf, gen, supplied))
        pos += len(surf)
    return out


def strip_parens(text: str) -> str:
    return re.sub(r"[(（][^)）]*[)）]", "", text)


def cut_comma(text: str) -> str:
    """双语一行「原词,翻译」：只在括号外的逗号处切（与 parseLrc 一致）。"""
    depth = 0
    for i, ch in enumerate(text):
        if ch in "(（":
            depth += 1
        elif ch in ")）":
            depth = max(0, depth - 1)
        elif ch in ",，" and depth == 0:
            return text[:i]
    return text


def lab_line(raw: str):
    """一行 .lrc → (time_tag, comment, fields) 或 (None, 原因)"""
    stamps = TIME.findall(raw)
    if not stamps:
        return None
    body = BRACKET.sub("", WORD_TAG.sub("", TIME.sub("", raw)))
    plain = strip_parens(body)
    if KANA.search(plain):
        body = cut_comma(body)
        plain = strip_parens(body)
    if not plain.strip():
        return None
    has_paren_reading = any(s for kind, _, s in units_of(body) if kind == "kanji" and s)
    if not KANA.search(plain) and not has_paren_reading:
        return None  # 中文行 / 纯英文行：不归这里
    fields = []
    for kind, surf, gen, supplied in per_char_readings(units_of(body)):
        if kind != "kanji":
            continue
        reading = re.sub(r"\s+", "", supplied or gen)
        if not MORA.search(reading):
            return ("skip", f"{surf} 翻不出假名")
        fields.append(reading)
    if not fields:
        return None
    # 注释用清洗后的原文，方便人工核对（# 开头，parseKanaLab 会跳过整行）
    comment = re.sub(r"\s+", " ", plain).strip()
    tag = f"[{stamps[0][0]}:{stamps[0][1]}]"
    return (tag, comment, fields)


def find_lrc(song_dir: Path, root: Path) -> Path | None:
    cands = sorted(p for p in song_dir.iterdir() if p.suffix.lower() == ".lrc")
    if cands:
        return cands[0]
    table_path = root / "audio_sources.json"
    if table_path.is_file():
        try:
            table = json.loads(table_path.read_text(encoding="utf-8"))
        except Exception:
            return None
        key = song_dir.name.split("·")[0]
        src = table.get(key) or table.get(song_dir.name)
        if isinstance(src, dict):
            src = src.get("posix") or src.get("win")
        if isinstance(src, str):
            lrc = Path(re.sub(r"\.[^./\\]+$", ".lrc", src))
            if lrc.is_file():
                return lrc
    return None


def build(lrc_path: Path):
    try:
        text = lrc_path.read_bytes().decode("utf-8-sig", "replace")
    except OSError:
        text = lrc_path.read_text(encoding="utf-8", errors="replace")
    rows, skipped = [], []
    for raw in text.splitlines():
        got = lab_line(raw)
        if not got:
            continue
        if got[0] == "skip":
            skipped.append((raw.strip(), got[1]))
            continue
        tag, comment, fields = got
        rows.append(f"# {comment}\n{tag} {' '.join(fields)}")
    return rows, skipped


def main() -> int:
    ap = argparse.ArgumentParser(description="生成 kana.lab（汉字读音，供简谱假名注音用）")
    ap.add_argument("--root", default=DEFAULT_ROOT)
    ap.add_argument("--only", action="append", default=[], help="只处理歌名含这些关键词的歌")
    ap.add_argument("--exact", action="store_true",
                    help="--only 的关键词要和歌名一字不差（网页按单曲调用用这个，免得子串误伤同名续作/分 stem 版）")
    ap.add_argument("--json", action="store_true", help="只打一行 JSON 结果（给网页调用，不再打人读的那些行）")
    ap.add_argument("--write", action="store_true", help="真的写入 <歌>/kana.lab（默认只读统计）")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的 kana.lab")
    args = ap.parse_args()
    if not args.root:
        ap.error("缺少 --root：请传产物目录，或设置 SHEETSAGE2_OUT_ROOT / SHEET2JP_AI_ROOT 环境变量")

    root = Path(args.root)
    if not root.is_dir():
        print(f"根目录不存在：{root}", file=sys.stderr)
        return 2

    jobs = []
    for d in sorted(root.iterdir()):
        if not d.is_dir() or d.name.startswith("."):
            continue
        if args.only and not (d.name in args.only if args.exact else any(k in d.name for k in args.only)):
            continue
        has_score = any((sub / "score.jp").is_file() for sub in d.iterdir() if sub.is_dir())
        if not has_score:
            continue
        lrc = find_lrc(d, root)
        if lrc:
            jobs.append((d, lrc))

    total_lines = total_skipped = written = kept = 0
    report = []
    for d, lrc in jobs:
        rows, skipped = build(lrc)
        total_lines += len(rows)
        total_skipped += len(skipped)
        target = d / "kana.lab"
        exists = target.is_file()
        entry = {"name": d.name, "lrc": lrc.name, "rows": len(rows), "existed": exists, "written": False,
                 "skipped": [{"line": raw.strip()[:70], "reason": why} for raw, why in skipped]}
        if exists and not args.force:
            kept += 1
            status = "已存在（--force 才覆盖）"
        elif args.write and rows:
            target.write_text("\n".join(rows) + "\n", encoding="utf-8")
            written += 1
            entry["written"] = True
            status = f"写 {len(rows)} 行"
        else:
            status = f"{len(rows)} 行" + ("（只读）" if not args.write else "（没有可写的行）")
        report.append(entry)
        if not args.json:
            print(f"  {d.name}｜{lrc.name}｜{status}" + (f"｜跳过 {len(skipped)} 行" if skipped else ""))
            for raw, why in skipped[:3]:
                print(f"      ⚠️ {why}：{raw[:60]}")

    if args.json:
        print(json.dumps({"songs": report, "total": len(jobs), "lines": total_lines,
                          "skipped": total_skipped, "written": written, "kept": kept,
                          "write": bool(args.write)}, ensure_ascii=False))
        return 0
    print(f"\n共 {len(jobs)} 首｜可写行 {total_lines}｜跳过 {total_skipped}"
          + (f"｜写入 {written} 首" if args.write else "｜未写入（加 --write）")
          + (f"｜已有 {kept} 首" if kept else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
