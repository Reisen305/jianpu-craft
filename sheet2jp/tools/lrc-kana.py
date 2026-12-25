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
import bisect
import itertools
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
# 中文译文的常见简体字 / 虚词（与 src/lyrics.ts 的 ZH_TRANSLATION_HINT 同一口径）
ZH_TRANSLATION_HINT = re.compile(r"[这那们吗呢吧啊呀哦哟啦嘛呐么为会说还过没给让把被从对着里泪梦风阳阴谁时爱]")
# 中文歌词站常把日文汉字写成简体：送进 UniDic 前归一成日文字形（只做 1:1 字形替换，不改长度）。
SIMPLIFIED_TO_JP = str.maketrans(
    "杀树谁阳时泪长则场涂换热瞬间叶泄课映为这们说还过没给让把被从对着里梦风阴爱见门问开关过还读写书岁发听语话预别缲闻颜约练习",
    "殺樹誰陽時涙長側場塗換熱瞬間葉泄課映為這們説還過沒給譲把被従対着裡夢風陰愛見門問開関過還読寫書歳発聴語話預別繰聞顔約練習",
)
# 少数固定写法按词纠正（单字映射会把「则」归成「側」以外的用法）
WORD_FIXES = {
    "木泄れ日": "木漏れ日",
}

# UniDic 对多音词只给一个通用读音，歌词里常见别的唱法。这里给候选，由 lrc-kana.py
# 用「整行 mora 数 vs 本句可用音符数」挑最贴谱面的一个；候选首项是保留的默认值，
# 并列时仍用 UniDic 的结果，避免无可验证信号时乱改。
READING_CANDIDATES = {
    "私": ("わたし", "わたくし"),
    "明日": ("あした", "あす"),
    "瞬く": ("またたく", "しばたたく"),
}
# 行首时间的容差：与配词窗口的边界口径一致，本句票数按 [t-0.45, 下一行 t-0.45) 切。
NOTE_WINDOW_TOL = 0.45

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


def reading_options(units):
    """→ (默认 fields, 候选 fields 组合, 每个 kanji 字段的原字)。

    候选只对 READING_CANDIDATES 里的词条展开；括号注音（supplied）优先级不变，
    不受候选影响。fields 与旧 `per_char_readings` 的 `gen/supplied` 口径一致：
    每个汉字段一段去掉空白后的假名读音。
    """
    surface = "".join(u[1] for u in units)
    per_char = [""] * len(surface)
    norm = normalize_japanese(surface)
    candidates = []
    off = 0
    for w in tagger(norm):
        s = w.surface
        idx = norm.find(s, off)
        if idx < 0:
            continue
        off = idx
        kana = getattr(w.feature, "kana", None) or s
        parts = split_reading(s, kana) if KANJI.search(s) else list(s)
        if len(parts) != len(s):
            parts = (parts + [""] * len(s))[:len(s)]
        for q, p in enumerate(parts):
            if idx + q < len(per_char):
                per_char[idx + q] = p
        choices = READING_CANDIDATES.get(s)
        if choices and KANJI.search(s):
            variants = [parts]
            for cand in choices:
                cp = split_reading(s, hira(cand))
                cp = (cp + [""] * len(s))[:len(s)]
                if cp not in variants:
                    variants.append(cp)
            candidates.append((idx, len(s), variants))
        off += len(s)

    def fields_from(pc):
        out = []
        pos = 0
        for kind, surf, supplied in units:
            if kind == "kanji":
                reading = supplied if supplied else hira("".join(pc[pos:pos + len(surf)]))
                out.append(re.sub(r"\s+", "", reading))
            pos += len(surf)
        return out

    default_fields = fields_from(per_char)
    kanji_surfs = [surf for kind, surf, _ in units if kind == "kanji"]
    combos = []
    if candidates:
        for picked in itertools.product(*[c[2] for c in candidates]):
            pc = per_char[:]
            for (idx, ln, _), parts in zip(candidates, picked):
                pc[idx:idx + ln] = parts
            fields = fields_from(pc)
            if fields not in combos:
                combos.append(fields)
    return default_fields, combos, kanji_surfs


def mora_count(reading: str) -> int:
    """假名读音的 mora 数：单字符小写假名（ゃゅょ…）并进前一个 mora，长音 ー 单独算。"""
    n = 0
    for ch in reading:
        if SMALL.match(ch) and n > 0:
            continue
        if MORA.match(ch):
            n += 1
    return n


def plain_kana_mora(text: str) -> int:
    """歌词正文里假名部分的 mora 数（汉字交给 fields 的读音）。"""
    n = 0
    for ch in text:
        if KANJI.match(ch):
            continue
        if MORA.match(ch):
            if SMALL.match(ch) and n > 0:
                continue
            n += 1
    return n


def choose_fields(parts: dict, note_count: int) -> list[str]:
    """按整句 mora 数与可用音符数挑多音词候选；没有音符或并列时保留 UniDic 默认。"""
    fields = parts["fields"]
    combos = parts["combos"]
    if not combos or note_count <= 0:
        return fields
    plain_mora = plain_kana_mora(parts["plain"])

    def score(cand: list[str]) -> int:
        return abs(sum(mora_count(f) for f in cand) + plain_mora - note_count)

    best = fields
    best_score = score(fields)
    for cand in combos:
        s = score(cand)
        if s < best_score:
            best, best_score = cand, s
    return best


def load_note_times(song_dir: Path | None) -> list[float]:
    """歌曲目录里人声旋律的起音时间；没有 melody_vocal 时退回完整旋律。"""
    if song_dir is None:
        return []
    for name in ("melody_vocal.lab", "melody_full.lab"):
        path = song_dir / name
        if not path.is_file():
            continue
        out = []
        for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
            cols = raw.split()
            if not cols:
                continue
            try:
                out.append(float(cols[0]))
            except ValueError:
                continue
        if out:
            return sorted(out)
    return []


def count_notes(notes: list[float], start: float, next_start: float | None) -> int:
    if not notes:
        return 0
    lo = start - NOTE_WINDOW_TOL
    if next_start is None:
        return len(notes) - bisect.bisect_left(notes, lo)
    hi = next_start - NOTE_WINDOW_TOL
    return bisect.bisect_left(notes, hi) - bisect.bisect_left(notes, lo)


def strip_parens(text: str) -> str:
    return re.sub(r"[(（][^)）]*[)）]", "", text)


def japanese_space_column_enabled(source: str) -> bool:
    """两个以上半角空格作译文栏的整首投票；规则与 src/lyrics.ts 同。"""
    mixed = hits = 0
    for raw in source.splitlines():
        if not TIME.search(raw):
            continue
        text = WORD_TAG.sub("", TIME.sub("", BRACKET.sub("", raw))).strip()
        if not KANA.search(text) or re.search(r"[/／,，]", text):
            continue
        for m in re.finditer(r"[ \t]{2,}", text):
            head = text[:m.start()]
            tail = text[m.end():].strip()
            if not KANA.search(head) or not tail or KANA.search(tail) or not KANJI.search(tail):
                continue
            mixed += 1
            if ZH_TRANSLATION_HINT.search(tail):
                hits += 1
            break
    return hits >= 2 and hits * 2 >= mixed


def japanese_inline_cut(text: str, has_furigana: bool, use_space_column: bool) -> int:
    """日文原词＋中文译文同行的分界；与 src/lyrics.ts 的 japaneseInlineCut 同口径。"""
    def jp_head(head: str) -> bool:
        return bool(KANA.search(head)) or (has_furigana and bool(KANJI.search(head)))

    def translation_tail(tail: str) -> bool:
        t = tail.strip()
        return bool(t) and not KANA.search(t) and bool(KANJI.search(t))

    best = -1

    def consider(cut: int) -> None:
        nonlocal best
        if cut > 0 and (best < 0 or cut < best):
            best = cut

    for m in re.finditer(r"[/／]", text):
        cut = m.start()
        if cut > 0 and jp_head(text[:cut]) and translation_tail(text[cut + 1:]):
            consider(cut)
    if KANA.search(text):
        m = re.search(r"[,，]", text)
        if m:
            comma = m.start()
            use_comma = best < 0
            if not use_comma and comma < best:
                between = text[comma + 1:best]
                core = re.sub(r"[\s\W_]+", "", between)
                use_comma = core == "" or (not KANA.search(between) and bool(ZH_TRANSLATION_HINT.search(core)))
            if use_comma:
                consider(comma)
    if best >= 0:
        return best
    if use_space_column:
        for m in re.finditer(r"[ \t]{2,}", text):
            cut = m.start()
            if cut > 0 and jp_head(text[:cut]) and translation_tail(text[m.end():]):
                return cut
    return -1


def cut_japanese_column(text: str, use_space_column: bool) -> str:
    """切掉行内中文译文栏；与 parseLrc 的切法一致（保留切在逗号后的右括号）。"""
    has_paren_reading = any(s for kind, _, s in units_of(text) if kind == "kanji" and s)
    cut = japanese_inline_cut(text, has_paren_reading, use_space_column)
    if cut <= 0:
        return text
    head = text[:cut]
    close = re.match(r"[,，]\s*([】」）)]+)", text[cut:])
    if close:
        head += close.group(1)
    return head


def normalize_japanese(text: str) -> str:
    """简体字形归一到日文字形，长度不变，读音位置仍能对回原文。"""
    out = text
    for src, dst in WORD_FIXES.items():
        out = out.replace(src, dst)
    return out.translate(SIMPLIFIED_TO_JP)


def prepare_lab_line(raw: str, use_space_column: bool = False):
    """一行 .lrc → 预处理结果（还没按音符数选多音词候选）。"""
    stamps = TIME.findall(raw)
    if not stamps:
        return None
    body = BRACKET.sub("", WORD_TAG.sub("", TIME.sub("", raw)))
    plain = strip_parens(body)
    if is_credit(plain):
        return None  # 制作名单／纯符号行：没人唱，别写进读音底稿
    if KANA.search(plain):
        body = cut_japanese_column(body, use_space_column)
        plain = strip_parens(body)
    if not plain.strip():
        return None
    has_paren_reading = any(s for kind, _, s in units_of(body) if kind == "kanji" and s)
    if not KANA.search(plain) and not has_paren_reading:
        return None  # 中文行 / 纯英文行：不归这里
    units = units_of(body)
    default_fields, combos, surfs = reading_options(units)
    if not default_fields:
        return None
    start = float(stamps[0][0]) * 60 + float(stamps[0][1])
    # 注释用清洗后的原文，方便人工核对（# 开头，parseKanaLab 会跳过整行）
    comment = re.sub(r"\s+", " ", plain).strip()
    tag = f"[{stamps[0][0]}:{stamps[0][1]}]"
    return {
        "raw": raw,
        "start": start,
        "tag": tag,
        "comment": comment,
        "plain": plain,
        "fields": default_fields,
        "combos": combos,
        "surfs": surfs,
    }


def finish_lab_line(parts: dict, note_count: int = 0):
    """选完候选读音再检查是否每个汉字都翻出了假名。"""
    fields = choose_fields(parts, note_count)
    for surf, reading in zip(parts["surfs"], fields):
        if not MORA.search(reading):
            return ("skip", f"{surf} 翻不出假名")
    return (parts["tag"], parts["comment"], fields)


def lyric_start_times(text: str) -> list[float]:
    """LRC 里所有会唱的行的起点（含纯假名行，哪怕它不进 kana.lab）——用来切每句的音符窗口。"""
    out = set()
    for raw in text.splitlines():
        stamps = TIME.findall(raw)
        if not stamps:
            continue
        body = BRACKET.sub("", WORD_TAG.sub("", TIME.sub("", raw)))
        plain = strip_parens(body)
        if is_credit(plain):
            continue
        if not plain.strip():
            continue
        has_paren_reading = any(s for kind, _, s in units_of(body) if kind == "kanji" and s)
        if not KANA.search(plain) and not has_paren_reading:
            continue
        out.add(float(stamps[0][0]) * 60 + float(stamps[0][1]))
    return sorted(out)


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


def build(lrc_path: Path, song_dir: Path | None = None):
    try:
        text = lrc_path.read_bytes().decode("utf-8-sig", "replace")
    except OSError:
        text = lrc_path.read_text(encoding="utf-8", errors="replace")
    use_space_column = japanese_space_column_enabled(text)
    prepared = []
    for raw in text.splitlines():
        parts = prepare_lab_line(raw, use_space_column)
        if parts:
            prepared.append(parts)
    notes = load_note_times(song_dir)
    starts = lyric_start_times(text)
    rows, skipped = [], []
    for parts in prepared:
        nxt = next((s for s in starts if s > parts["start"] + 1e-6), None)
        note_count = count_notes(notes, parts["start"], nxt) if notes else 0
        got = finish_lab_line(parts, note_count)
        if got[0] == "skip":
            skipped.append((parts["raw"].strip(), got[1]))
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
        rows, skipped = build(lrc, d)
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
