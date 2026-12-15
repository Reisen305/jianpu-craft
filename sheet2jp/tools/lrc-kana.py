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

# ---- 署名行（制作名单）----
# `.lrc` 开头常把制作名单也打上时间戳：`作词 : すかぢ`、`混缩：COP 橘か苗`、`詞·曲:黒うさ`。
# 这些行有汉字、翻得出读音，但没人唱：写进 kana.lab 只是多几行没人用的稿子，人工核对时还碍眼。
# 判定与 `src/lyrics.ts` 的 `isCreditLine()` 同一套口径（那边管配词，这边管读音底稿），
# 只认「职务词打头」的名单；实词落在句中（「制作出的复制品」）照样是唱词。
CREDIT_LEAD = re.compile(r"^[\s►▶▸●○◆◇■□★☆♪♫·・\-–—_|/／※]+")
CREDIT_ROLE = re.compile(
    r"^(作詞|作词|作歌|作曲|編曲|编曲|混縮|混缩|混音|母帶|母带|製作人|制作人|製作團隊|制作团队"
    r"|製作公司|制作公司|製作組|制作组|製作|制作|監製|监制|出品人|出品|發行公司|发行公司|發行|发行"
    r"|原曲|原唱|翻唱|調教|调教|錄音棚|录音棚|錄音師|录音师|錄音|录音|曲繪|曲绘|繪圖|绘图|後期|后期"
    r"|配唱|演唱|和聲編寫|和声编写|和聲|和声|伴唱|伴奏|扒譜|扒谱|壓制|压制|剪輯|剪辑|美工|封面"
    r"|翻譯|翻译|校對|校对|協力|协力|鳴謝|鸣谢|特別感謝|特别感谢|字幕|動畫|动画|視頻|视频|PV)")
CREDIT_AMBIG = re.compile(r"^(製作|制作|演唱|和聲|和声|伴唱|伴奏|視頻|视频|字幕|封面|美工|動畫|动画|PV)")
CREDIT_TAIL_VERB = re.compile(r"^[着了過过出起得地中里时時在是我你他她它也都就要會会不没沒很最更之语語]")
CREDIT_ART = re.compile(r"^(曲繪|曲绘|繪圖|绘图)$")
CREDIT_FIELD = re.compile(r"^(词|詞|曲|歌|唄|呗|词曲|詞曲|演唱者)\s*[:：]")
CREDIT_CHAIN = re.compile(
    r"^(?:[词詞曲歌唄编編调調混縮缩]|作词|作曲|編曲|编曲|調教|调教)"
    r"(?:\s*[/／、|，,·・]\s*(?:[词詞曲歌唄编編调調混縮缩]|作词|作曲|編曲|编曲|調教|调教|制作|製作))+\s*[:：]")
CREDIT_EN = re.compile(
    r"^(lyrics?|words|music|composer?|compose[rd]?|arrange[rd]?|arrangement|arranger|vocal|mixing"
    r"|mixed|mastering|mastered|producer?|produced|publishers?|published|licen[cs]ed|guitar|bass"
    r"|drums?|piano|strings|chorus|recording|recorded)\s*[:：]", re.I)
CREDIT_MADE = re.compile(r"(?:^|[\s/／|])(?:lrc|lyric|lyrics|歌词|歌詞)\s*制作", re.I)
CREDIT_NAME_MADE = re.compile(r"^\S{1,16}(?:制作|製作)$")
CREDIT_SYMBOL = re.compile(r"^[^\w]+$")


def is_credit(text: str) -> bool:
    """这一行是不是制作名单／纯符号行（没人唱）。口径同 `lyrics.ts` 的 `isCreditLine`。"""
    if CREDIT_SYMBOL.match(text):
        return True
    lead = CREDIT_LEAD.sub("", text)
    if (CREDIT_FIELD.match(lead) or CREDIT_CHAIN.match(lead) or CREDIT_EN.match(lead)
            or CREDIT_MADE.search(lead)):
        return True
    role = CREDIT_ROLE.match(lead)
    if role:
        word = role.group(0)
        if CREDIT_ART.match(word) and re.match(r"^[\u3400-\u9fff]", lead[len(word):]):
            return False
        if not CREDIT_AMBIG.match(word):
            return True
        tail = re.sub(r"^[\s:：/／·・,，]+", "", lead[len(word):])
        if not CREDIT_TAIL_VERB.match(tail):
            return True
    return bool(CREDIT_NAME_MADE.match(lead)) and len(lead) <= 24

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
            # 汉字段后面跟着的假名（送假名）决定读音切到哪儿：先用"整词读音的尾巴 == 送假名"
            # 来定位，因为同一个假名可能在读音里更早出现（歌う = うたう，送假名う是第一个 mora；
            # 按"从前往后找第一个う"会切成空串，歌的读音整段丢掉，整行少一个 mora）。
            tail = hira("".join(chars[i:]))
            if tail and tail == "".join(k[len(k) - len(tail):]):
                pos = len(k) - len(tail)
            else:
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
    if is_credit(plain):
        return None  # 制作名单／纯符号行：没人唱，别写进读音底稿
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
        # 一台机器两套路径（posix 的 /mnt/music、Windows 的 I:\）都写在表里，
        # 必须按当前平台先试自己那套；以前固定先取 posix，Windows 上必然指向
        # 不存在的 /mnt/...，于是整首歌被判成"没有歌词"直接跳过（表现就是按钮没反应）。
        order = ("win", "posix") if os.name == "nt" else ("posix", "win")
        if isinstance(src, dict):
            cands_src = [src.get(k) for k in order if isinstance(src.get(k), str)]
        elif isinstance(src, str):
            cands_src = [src]
        else:
            cands_src = []
        for one in cands_src:
            lrc = Path(re.sub(r"\.[^./\\]+$", ".lrc", one))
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
