#!/usr/bin/env python3
"""只读：用 TIFA 强制对齐器量「每行歌词真正开口的时刻」，和 .lrc 戳并排出逐行偏移候选表。

为什么不是 lrc-audio-check.py 的升级版而是另一条路：那个是 CQT 能量比 + 全曲单一 lag，
只答得了「整首齐步走偏了多少」；像酸酸甜甜那种后半段比前半段多漂 1 s 的，它给不出逐行的数。
TIFA 直接给字级时间轴，于是每行都有自己的「音频开口」。

怎么切才可信（2026-10-30 在世末歌者/一个像夏天/酸酸甜甜上实测，别再退回去）：
  · 用切块：连续若干行凑一块，块内跨度 ≤ --block-span（默认 90 s），块头留 --pad-before（默认 9 s）。
  · 相邻两行的戳间隙 > --gap-split（默认 20 s）也收口：这种间隙基本是间奏，块跨过去时
    对齐器必须把全部文字塞进窗口，就把过门后的词硬摊在纯音乐上（2026-11-10 千之缘实测：
    34 s 间奏两侧同块 → 行 29-31 假差值 -32 s 还 usable、后一块置信度被拖到 0.385 全块不可用；
    按间隙切开后置信 0.675、判定从「局部漂移」变回「整首恒定 +0.46 s」）。
    阈值不取 12 s：憐歌 - Kanon 那种连着 13-14 s 一句的会被切成一两行的小块，行全算块头丢光。
  · 不要用单行窗（戳 ±3 s）：49 行里 14 行的结果正好等于 -3.00 s，即整行贴着窗头摊开，
    孤立窗里没有前文可参照，绝对时刻整体偏早 2~3 s。
  · 不要用整首：世末歌者 321.8 s 在第 24 行起整体崩掉（+46 s）。短歌（≤250 s）能跑，
    但同一首歌切块的结果和整首 42/46 行一致，没必要冒这个险。
  · 门是 diagnosis.json 的 `confidence`：实测分块 0.52~0.76 / 整首 0.13~0.36 / 单行窗 ≈0，
    和可靠性同向。`agreement` 恒为 0.98~1.00、错得离谱的单行窗里 `monotonicity` 也有 0.95+，
    这两个当门会误判。
  · 每块的前 --head-lines（默认 3）行不算数，落点贴着块起点的行也不算数（同上一种伪影）。

日语歌（2026-10-31）：TIFA-1.0 一个模型里就有 zh/ja/en/yue 四套音素，缺的从来不是模型，
是 MeCab 的分词词典。UniDic 3.1.1 解到 env 的 `site-packages/unidic/dicdir/`（要同时有
`sys.dic`、`dicrc` 和 `mecabrc`），`-l ja` 就能切。语言按歌词自动挑（见 pick_language），
`--language` 显式给了就不自动。
送进 .txt 前要清两类东西，否则 infer.py **整块**丢弃（"Skipping 'B01': G2P failed"）：
  · 「」这类全角标点，和 々〆 这类归 Lo 但词典里没条目的记号（g2p_text / ODD）。
    KOTOKO - 同じ空の下で 就栽在一个 々 上，一行顶住 → 整首 37 行没了。
  · 中文翻译。两种写法都要剔：同行的「唱的那句,翻译」（sung_text 切段），
    和单独占一行的翻译（整行没假名 → 丢掉）。終わりなき空の果て 实测：
    剔掉翻译行前可用 0 行，剔掉后可用 12 行、中位差 -0.07 s。

产出（真实 .lrc / score.jp 一个字不动）：
  --stats   默认 <产物目录>/.lrc-audio.json：每首一行汇总，给首页「音」徽章和工作页用
  --lines   默认 <产物目录>/.lrc-audio-lines/<歌名>.lines.json：逐行明细（含不可用的行和原因），
            汇总里记成 linesFile。放产物根是因为网页词行要按它显示每行的差值；
            音频/TextGrid 这些一次性的中间件仍旧只落在 --scratch（可清）。

用法（必须用装了 textgrid 的解释器）：
  ~/miniconda3/envs/tifa/bin/python tools/lrc-tifa-align.py [--only 关键词 ...] [--all]
  网页上「只跑这一首」用 `--exact --only <歌名>`：不加 --exact 时 --only 是子串匹配，
  短歌名会把别的歌一起捞进来（实测「Ib」能命中一整批）。
  网页路径还带 `--prepared <json>`：服务端先用 lyric-rows.mjs（与词行面板同一套解析与键）
  把人工「跳过」的行剔掉再备料，对齐器只量真正要唱的行；汇总里记 `skipped` 键集，
  跳过状态后来改过时面板据此标「差值是旧的」。独立 CLI 不给 --prepared 就自己解析 .lrc，
  不读词行状态表。
"""
import argparse
import difflib
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path

import textgrid

_ai_root = os.environ.get("SHEET2JP_AI_ROOT") or None
_sheets_root = os.environ.get("SHEETSAGE2_OUT_ROOT")
DEFAULTS = {
    "root": _sheets_root or (str(Path(_ai_root) / "outputs" / "audio" / "sheetsage2") if _ai_root else None),
    "tifa": os.environ.get("TIFA_REPO") or (str(Path(_ai_root) / "vendor" / "TIFA") if _ai_root else None),
    "model": os.environ.get("TIFA_MODEL") or (str(Path(_ai_root) / "models" / "audio" / "TIFA" / "TIFA-1.0" / "model.pt") if _ai_root else None),
}
SR = 48000                      # TIFA configs/base.yaml: audio_sample_rate
FILL = {"SP", "", "#"}          # --fill SP 打在空隙上的标记，配词时不算字
LOW_CONF = 0.40                 # 实测：可信的分块 ≥0.52，崩掉的整首 ≤0.36，取中间当门
PIN_TOL = 0.05                  # 落点距块起点小于这个秒数 = 贴着块头摊开，不算数


# 々（迭代号：重复前一个字，U+3005）这类记号 Unicode 归 Lo，[\W_] 抓不到，
# UniDic 词典里也没有条目 → g2p 照样报 "could not be converted"，跟「」一起剔掉。
ODD = "々〆〻〼〽〷〾〿"
_DROP_ODD = {ord(c): None for c in ODD}


def norm(s):
    """去空白与标点，只留字（中日英都算字）；对齐器回写的文本取自同一份歌词，这样能对上"""
    return re.sub(r"[\W_]+", "", s, flags=re.UNICODE).translate(_DROP_ODD).lower()


# TIFA 的 g2p 预处理只滤 ASCII 标点，「」・《》…－这些一圈就报 "could not be converted by any
# converter"，而且 infer.py 是整块丢弃（Skipping 'B01'）——一行坏掉，整块 20 行全没了。
# 送进去之前先把非字字符换成空格；行号靠 map_tokens_to_lines 按字序 difflib 折回，不靠行数，
# 所以删标点不会把行错位（norm() 本来就把这些字符丢掉，两边口径一致）。
def g2p_text(text):
    s = re.sub(r"[\W_]+", " ", text, flags=re.UNICODE)
    for c in ODD:
        s = s.replace(c, " ")
    return re.sub(r"\s+", " ", s).strip()


def pick_language(lines):
    """有假名就当日语歌走 -l ja：TIFA-1.0 一个模型带 zh/ja/en/yue 四套音素，缺的从来不是模型，
    是 MeCab 的 UniDic 词典。汉字歌里混几个假名不可能，所以只看假名存不存在。"""
    kana = sum(1 for l in lines for ch in l["text"] if "぀" <= ch <= "ヿ")
    return "ja" if kana >= 5 else "zh"


SEP = re.compile(r"[,，、;；/｜|]")


def sung_text(text, lang):
    """日语歌的 .lrc 十首有九首带中文翻译，两种写法：同一行逗号后面（形のない花那种）
    和单独占一行（終わりなき空の果て、眠れる森の王子那种）。翻译根本不在音频里，
    喂给对齐器就是凭空多出一串 token，它只能硬塞进旋律 → 整块 confidence 掉到 0.3 档
    （中文歌都在 0.5~0.7）。整行没假名的直接丢掉（返回空串，调用处过滤）；
    同行的按分隔号切开，ja 留带假名的段、zh 留不带假名的段，切不开或两段同语言就原样返回。"""
    if lang == "ja" and not any("぀" <= c <= "ヿ" for c in text):
        return ""
    segs = [s.strip() for s in SEP.split(text) if s.strip()]
    if len(segs) < 2:
        return text
    has = [any("぀" <= c <= "ヿ" for c in s) for s in segs]
    if all(has) or not any(has):
        return text
    keep = [s for s, h in zip(segs, has) if h == (lang == "ja")]
    return " ".join(keep) or text


LRC_LINE = re.compile(r"^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$")
# 曲词署名行（「作曲 : DELA_P」这种）在 .lrc 里也带戳，可歌里根本没唱这几句。
# 单翼飞翔第一轮就是它们把跨度拉到 +25 s，先剔掉再参与对齐。
CREDIT = re.compile(r"^\s*(作曲|作词|编曲|制作|监制|混音|母带|和声|吉他|钢琴|曲|词|歌词|"
                    r"music|lyrics|arrang(?:ement|er)|compose?(?:r)?|producer|mix(?:ing|er)?|recording)\s*[:：/]",
                    re.IGNORECASE)
# 「郑重感谢Yonder Voice的授权」这种授权致谢也不唱（千之缘 [00:00.00]，拿到假差值 +2.58 s）。
# 必须「感谢/感謝」和「授权/授權」同现才认：语料里另外三首的「感谢你予我希望」等都是真唱词。
THANKS_AUTH = re.compile(r"(?:感谢|感謝).*(?:授权|授權)")


def parse_lrc(path):
    """与 score-browser 的 find_lrc + 配词侧一致：逐行取第一个时间戳，丢元数据行/空文本行/纯符号行"""
    out = []
    for raw in Path(path).read_text(encoding="utf-8", errors="replace").splitlines():
        mt = LRC_LINE.match(raw.strip())
        if not mt:
            continue
        mm, ss, cs, text = mt.groups()
        text = re.sub(r"\[[0-9]{1,2}:[0-9]{2}(?:[.:][0-9]{1,3})?\]", "", text).strip()
        if not text or not re.search(r"[\w぀-ヿ一-鿿]", text) or CREDIT.match(text) or THANKS_AUTH.search(text):
            continue
        out.append({"t": int(mm) * 60 + int(ss) + int((cs or "0").ljust(3, "0")[:3]) / 1000, "text": text})
    out.sort(key=lambda x: x["t"])
    return out


def resolve_song(root, name):
    """音频与 .lrc 的解析顺序抄 score-browser.server.find_lrc：① 歌目录里的 *.lrc ② audio_sources.json 源音频同名 .lrc"""
    d = Path(root) / name
    score = d / "固定调简谱" / "score.jp"
    if not score.is_file():
        return None
    table = json.loads((Path(root) / "audio_sources.json").read_text(encoding="utf-8")) if (Path(root) / "audio_sources.json").is_file() else {}
    cands = sorted(p.name for p in d.iterdir() if p.suffix.lower() == ".lrc")
    lrc = str(d / cands[0]) if cands else None
    src = None
    for key in (name.split("·")[0], name):
        v = table.get(key)
        src = v if isinstance(v, str) else (v or {}).get("posix") or (v or {}).get("win")
        if src:
            break
    if not lrc and src:
        alt = re.sub(r"\.[^./\\]+$", ".lrc", src)
        if Path(alt).is_file():
            lrc = alt
    audio = src if src and Path(src).is_file() else None
    return {"dir": str(d), "score": str(score), "lrc": lrc, "audio": audio}


def audio_duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", path], capture_output=True, text=True)
    return float(out.stdout.strip())


def plan_blocks(lines, dur, span, pad_before, pad_after, gap_split=20.0):
    """连续行凑块：跨度超 span 就收口；相邻戳间隙超 gap_split（间奏）也收口——块跨过间奏时
    对齐器会把过门后的词硬摊在纯音乐上（见文件头 2026-11-10）。块头往前多留 pad_before 秒
    （不是 3 秒——见文件头），右界取下一块首行的戳 + pad_after，于是相邻块首尾相接、
    每块最后一行也有完整上下文。"""
    blocks, start = [], 0
    for i in range(len(lines)):
        too_long = lines[i]["t"] - lines[start]["t"] > span and i > start
        big_gap = i > start and lines[i]["t"] - lines[i - 1]["t"] > gap_split
        if too_long or big_gap:
            blocks.append((start, i - 1))
            start = i
    blocks.append((start, len(lines) - 1))
    out = []
    for k, (b, e) in enumerate(blocks, start=1):
        lo = max(0.0, lines[b]["t"] - pad_before)
        hi = min(dur, lines[e + 1]["t"] + pad_after) if e + 1 < len(lines) else dur
        if hi > lo:
            out.append({"ident": f"B{k:02d}", "first": b, "last": e, "lo": lo, "hi": hi})
    return out


def map_tokens_to_lines(tokens, lines, base):
    """texts 层的字按顺序拼起来，用 difflib 折回「第几行」；返回 {全局行号: (起点, 终点)} 和覆盖率"""
    tchars, tpos = [], []
    for k, (a, b, txt) in enumerate(tokens):
        for ch in norm(txt):
            tchars.append(ch)
            tpos.append(k)
    schars, sline = [], []
    for ln, l in enumerate(lines, start=base):
        for ch in norm(l["text"]):
            schars.append(ch)
            sline.append(ln)
    if not tchars or not schars:
        return {}, 0.0
    t2s = [None] * len(tchars)
    matched = 0
    for i0, j0, size in difflib.SequenceMatcher(None, tchars, schars, autojunk=False).get_matching_blocks():
        for k in range(size):
            t2s[i0 + k] = j0 + k
            matched += 1
    onset, end = {}, {}
    for k, (a, b, txt) in enumerate(tokens):
        pos = next((t2s[p] for p in range(len(tchars)) if tpos[p] == k and t2s[p] is not None), None)
        if pos is None:
            continue
        ln = sline[pos]
        onset[ln] = min(onset.get(ln, a), a)
        end[ln] = max(end.get(ln, b), b)
    return {ln: (onset[ln], end[ln]) for ln in onset}, matched / len(tchars)


def texts_tier(tg):
    """textgrid 库的 Interval 字段是 minTime/maxTime/mark（不是 Praat 那套 start/end/value）"""
    for tier in tg:
        if tier.name == "texts":
            return [(float(i.minTime), float(i.maxTime), str(i.mark)) for i in tier]
    return []


def quant(a, p):
    s = sorted(a)
    return s[min(len(s) - 1, max(0, int(p * (len(s) - 1))))] if s else float("nan")


def med(a):
    return statistics.median(a) if a else float("nan")


def align_song(name, paths, a, work):
    """一整首歌：切块 → ffmpeg 取窗 → 跑 infer.py → 读 TextGrid/diagnosis → 逐行折回。返回明细行 + 汇总"""
    lines = parse_lrc(paths["lrc"])
    skipped = None
    if a.prepared:
        # 网页路径：服务端按词行面板同一套解析（lyric-rows.mjs）备好料，人工「跳过」的行已剔掉。
        # 键是 Node 侧的 lyricLineKey（百分秒|清洗文本），Python 不另算一份；原样记进汇总，
        # 面板拿当前跳过键集跟它比，不一样就知道这份数字旧了。
        data = json.loads(Path(a.prepared).read_text(encoding="utf-8"))
        lines = sorted(data.get("lines") or [], key=lambda x: x["t"])
        skipped = sorted(data.get("skipped") or [])
    if len(lines) < a.min_lines:
        return None, {"ok": False, "reason": f"可用歌词行只有 {len(lines)}"}
    dur = audio_duration(paths["audio"])
    blocks = plan_blocks(lines, dur, a.block_span, a.pad_before, a.pad_after, a.gap_split)
    in_dir = work / "in"
    out_dir = work / "out"
    if work.exists():
        shutil.rmtree(work)
    in_dir.mkdir(parents=True)
    lang = a.language or pick_language(lines)
    # 日语 .lrc 十有八九是「唱的那句 + 中文翻译」写在同一行（形のない花那种）。
    # 只给 -L en 的话，中文成语会被 MeCab 当成日语硬切，一个 token 崩 → infer.py 整块丢弃
    # （'Skipping B01'）。实测 -l ja -L zh,en 和 -l zh -L ja,en 都能出 TextGrid；
    # 中文歌保持原来的 -l zh -L en，免得把已经跑过的 12 首数字改了口径。
    ext = "zh,en" if lang == "ja" else a.extended_language
    for b in blocks:
        seg = lines[b["first"]: b["last"] + 1]
        texts = [t for t in (g2p_text(sung_text(x["text"], lang)) for x in seg) if t]
        if not texts:
            # 整块都是翻译行（假名一个没有）——宁可原样喂进去，也别给 infer.py 一个空文件
            texts = [g2p_text(x["text"]) for x in seg]
        (in_dir / f"{b['ident']}.txt").write_text("\n".join(texts), encoding="utf-8")
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                        "-ss", f"{b['lo']:.3f}", "-t", f"{b['hi'] - b['lo']:.3f}", "-i", paths["audio"],
                        "-ac", "1", "-ar", str(SR), str(in_dir / f"{b['ident']}.wav")], check=True)
    log = subprocess.run([sys.executable, "infer.py", str(in_dir), "-m", a.model,
                          "-l", lang, "-L", ext, "-o", str(out_dir),
                          "--fill", "SP", "--stat", "--batch-size", "1"],
                         cwd=a.tifa, capture_output=True, text=True, timeout=a.timeout)
    grids = sorted(out_dir.glob("*.TextGrid"))
    if not grids:
        # loguru 的告警走 stdout，ANSI 颜色码得刮掉才塞得进徽章悬停
        allout = re.sub(r"\x1b\[[0-9;]*m", "", (log.stdout or "") + (log.stderr or ""))
        if "G2P failed" in allout:
            bad = re.search(r"chain: \[([^\]]*)\]", allout)
            reason = (f"G2P 切不了（按 -l {lang}）：" +
                      (f"顶住的字符 {bad.group(1)[:60]}" if bad else "没有可切的字") +
                      "；日语要 UniDic 词典（env 的 site-packages/unidic/dicdir）")
        else:
            reason = "infer.py 跑完没出 TextGrid：" + allout.strip()[-120:].replace("\n", " ")
        return None, {"ok": False, "reason": reason}
    diag = {}
    dj = out_dir / "statistics" / "diagnosis.json"
    if dj.is_file():
        diag = {r["identifier"]: r for r in json.loads(dj.read_text(encoding="utf-8"))}
    conf_of = {b["ident"]: (diag.get(b["ident"]) or {}).get("confidence") for b in blocks}

    rows, cov_low = [], []
    for b in blocks:
        f = out_dir / f"{b['ident']}.TextGrid"
        if not f.is_file():
            continue
        toks = [(x, y, m) for x, y, m in texts_tier(textgrid.TextGrid.fromFile(str(f)))
                if m.strip() not in FILL and norm(m)]
        seg = lines[b["first"]: b["last"] + 1]
        got, cov = map_tokens_to_lines(toks, seg, base=b["first"] + 1)
        if cov < 0.9:
            cov_low.append(b["ident"])
        conf = conf_of.get(b["ident"])
        for pos, ln in enumerate(range(b["first"] + 1, b["last"] + 2), start=1):
            if ln not in got:
                continue
            a0, a1 = got[ln]
            abs0, abs1 = a0 + b["lo"], a1 + b["lo"]
            why = []
            if conf is None or conf < a.min_conf:
                why.append(f"块置信度 {conf if conf is None else round(conf, 2)} < {a.min_conf}")
            if pos <= a.head_lines and b["first"] > 0:
                why.append(f"块头第 {pos} 行")
            if a0 <= a.pin_tol:
                why.append("落点贴着块起点")
            rows.append({
                "line": ln, "text": lines[ln - 1]["text"], "stamp": lines[ln - 1]["t"],
                "audio": round(abs0, 3), "audioEnd": round(abs1, 3),
                "delta": round(abs0 - lines[ln - 1]["t"], 3),
                "block": b["ident"], "conf": None if conf is None else round(conf, 3),
                "usable": not why, "why": "；".join(why),
            })
    rows.sort(key=lambda r: r["line"])
    ok_rows = [r for r in rows if r["usable"]]
    d = [r["delta"] for r in ok_rows]
    # 逐行落点应当随行号单调不减；不单调 = 对齐把词贴错了地方。跑第一轮就抓到一类真问题：
    # 有的 .lrc 是空耳出来的假英文（Silent love 那种 "When vejor ves"），文本压根对不上音频，
    # 对齐器只能硬凑，落点于是 +5 s / +12 s 地跳——这种歌不能给平移建议。
    mono_bad = sum(1 for x, y in zip(ok_rows, ok_rows[1:]) if y["audio"] < x["audio"] - 0.05)
    # 分快慢两种漂：块内每个块的 delta 先各自统计——如果一块之内基本是一个常数、
    # 块与块之间才跳变，那是「按段平移」能救的（单翼飞翔那种改过一半戳的歌就是这样）；
    # 块内都散成一片才叫真·逐行漂移。
    per_block = {}
    for r in ok_rows:
        per_block.setdefault(r["block"], []).append(r["delta"])
    bm = {k: {"median": round(med(v), 2),
              "iqr": round(quant(v, 0.75) - quant(v, 0.25), 2), "n": len(v)}
          for k, v in per_block.items() if len(v) >= 4}
    tight = [k for k, x in bm.items() if x["iqr"] <= 1.0]
    # 段间差 >0.7 s 且每段内部都贴着（IQR ≤1 s）才算「分段恒定」：酸酸甜甜实测
    # 前半 −1.59 / 后半 −2.40，各自 IQR 只有 0.43 和 0.49，整首挪一个数反而救不回后半
    seg_gap = max(x["median"] for x in bm.values()) - min(x["median"] for x in bm.values()) if bm else 0.0
    piecewise = len(bm) >= 2 and len(tight) == len(bm) and seg_gap > 0.7
    summary = {"ok": True, "lines": len(lines), "compared": len(rows), "usable": len(ok_rows),
               "median": round(med(d), 2) if d else None,
               "iqr": round(quant(d, 0.75) - quant(d, 0.25), 2) if len(d) > 3 else None,
               "spread": round(max(d) - min(d), 2) if d else None,
               "monoBad": mono_bad,
               "within035": sum(1 for x in d if abs(x) <= 0.35) if d else 0,
               "confMedian": round(med([c for c in conf_of.values() if c is not None]), 3),
               "blocks": len(blocks), "blockMedians": bm, "coverageLow": cov_low,
               "lang": lang, "song": name}
    if skipped is not None:
        summary["skipped"] = skipped
    if not d:
        summary.update({"reliable": False, "kind": "no-usable",
                        "verdict": "没有可用的行（全是块头或置信度不够）", "shift": None})
    elif mono_bad > max(1, len(ok_rows) // 7):
        summary.update({"reliable": False, "shift": None, "kind": "not-self-consistent",
                        "verdict": f"落点不自洽（{mono_bad}/{max(1, len(ok_rows) - 1)} 处后一行比前一行早）："
                                   "文本和录音对不上（空耳歌词或整首不同版本），这张表不能用"})
    elif len(d) < a.min_suggest:
        # 一行的实测不是「整首恒定」：眠れる森の王子 第一轮就凭 1 行（+2.54 s）拿到黄标平移建议。
        # 中位数、IQR 照旧算出来放在悬停里，但 kind 打成 thin，写回脚本和徽章都不许当成建议。
        summary.update({"reliable": False, "shift": None, "kind": "thin",
                        "verdict": f"过门的行只有 {len(d)} 行（< {a.min_suggest}），证据不够，"
                                   f"不给平移建议（中位差 {summary['median']:+.2f} s 只当参考）"})
    else:
        iqr, within = summary["iqr"] or 0.0, len([x for x in d if abs(x - summary["median"]) <= 0.6]) / len(d)
        summary["reliable"] = True
        if abs(summary["median"]) < 0.35 and iqr <= 1.2:
            summary.update({"kind": "aligned", "verdict": "戳贴着音频，不用动", "shift": round(summary["median"], 2)})
        elif iqr <= 0.8 and within >= 0.8:
            summary.update({"kind": "uniform", "verdict": "整首恒定偏移：戳可整体 %+.2f s" % summary["median"],
                            "shift": summary["median"]})
        elif piecewise:
            seg = "、".join(f"{k} {bm[k]['median']:+.2f}s" for k in sorted(bm))
            summary.update({"kind": "piecewise", "segGap": round(seg_gap, 2),
                            "verdict": f"分段恒定（{seg}）：整首平移会把好的带歪，按段分别挪", "shift": None})
        elif abs(summary["median"]) >= 0.5 and within >= 0.55:
            summary.update({"kind": "mostly-uniform", "verdict": "主体恒定 + 少数行漂移（逐行看）", "shift": None})
        else:
            summary.update({"kind": "drift", "verdict": "局部漂移：只能逐行挪", "shift": None})
    return rows, summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=DEFAULTS["root"], help="产物目录")
    ap.add_argument("--tifa", default=DEFAULTS["tifa"], help="TIFA 仓库目录（infer.py 在那）")
    ap.add_argument("--model", default=DEFAULTS["model"], help="model.pt 路径（不是目录）")
    ap.add_argument("--scratch", default=os.path.expanduser("~/.cache/xq-audit/tifa-align"),
                    help="切块音频/TextGrid 的落地处（可清）")
    ap.add_argument("--lines", default=None, help="逐行明细的目录（默认 <root>/.lrc-audio-lines）")
    ap.add_argument("--stats", default=None, help="每首汇总写到这个文件（默认 <root>/.lrc-audio.json）")
    ap.add_argument("--prepared", default=None,
                    help="备好的词行 JSON（{lines:[{t,text}], skipped:[键]}）：给了就不自己解析 .lrc。"
                         "网页路径用 lyric-rows.mjs 按人工「跳过」状态剔行后写这份；独立 CLI 不给则照常解析")
    ap.add_argument("--only", nargs="*", default=[], help="只跑歌名里含这些关键词的歌")
    ap.add_argument("--exact", action="store_true", help="--only 给完整歌名：按目录名精确匹配，不做子串")
    ap.add_argument("--all", action="store_true", help="逐行明细里连可用的行一起打（默认只打不可用/需要看的）")
    ap.add_argument("--block-span", type=float, default=90.0)
    ap.add_argument("--gap-split", type=float, default=20.0,
                    help="相邻两行戳间隙超过这个秒数就另起一块（间奏不跨块；调大到超过歌长可关掉）")
    ap.add_argument("--pad-before", type=float, default=9.0)
    ap.add_argument("--pad-after", type=float, default=3.0)
    ap.add_argument("--head-lines", type=int, default=3)
    ap.add_argument("--pin-tol", type=float, default=PIN_TOL)
    ap.add_argument("--min-conf", type=float, default=LOW_CONF)
    ap.add_argument("--min-lines", type=int, default=6, help="少于这么多行就别跑了，样本不够")
    ap.add_argument("--min-suggest", type=int, default=5,
                    help="过门的行少于这个数只给参考数，不给平移建议（kind=thin）")
    ap.add_argument("--language", default=None, help="默认按歌词自动判：假名多的走 ja，其余走 zh")
    ap.add_argument("--extended-language", default="en")
    ap.add_argument("--timeout", type=int, default=1800)
    a = ap.parse_args()
    _missing = [f"--{k}" for k in ("root", "tifa", "model") if not getattr(a, k)]
    if _missing:
        ap.error("缺少 " + "、".join(_missing) + "：请用命令行参数提供，或设置 SHEET2JP_AI_ROOT（旧 <AI> 布局）/ SHEETSAGE2_OUT_ROOT / TIFA_REPO / TIFA_MODEL 环境变量")
    if a.stats is None:
        a.stats = str(Path(a.root) / ".lrc-audio.json")
    if a.lines is None:
        a.lines = str(Path(a.root) / ".lrc-audio-lines")
    if shutil.which("ffmpeg") is None:
        sys.exit("要 ffmpeg 切块")

    root = Path(a.root)
    names = [p.name for p in sorted(root.iterdir()) if p.is_dir() and not p.name.startswith(".")]
    if a.only:
        names = [n for n in names if (n in set(a.only) if a.exact else any(k in n for k in a.only))]
    stats_path = Path(a.stats)
    stats = {"at": int(time.time()), "songs": {}}
    if stats_path.is_file():
        try:
            stats = json.loads(stats_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    stats.setdefault("songs", {})
    lines_dir = Path(a.lines)
    lines_dir.mkdir(parents=True, exist_ok=True)

    print(f"{'歌':<34} {'行':>4} {'可用':>4} {'中位差':>7} {'IQR':>5} {'±0.35':>6} {'置信':>5}  判定")
    todo = []
    for n in names:
        paths = resolve_song(root, n)
        if not paths:
            continue
        if not paths["lrc"]:
            stats["songs"][n] = {"ok": False, "reason": "没有 .lrc", "at": int(time.time())}
            continue
        if not paths["audio"]:
            stats["songs"][n] = {"ok": False, "reason": "audio_sources.json 里没有源音频", "at": int(time.time())}
            continue
        todo.append((n, paths))
    for i, (n, paths) in enumerate(todo, start=1):
        slug = re.sub(r"[^\w.-]+", "_", n)[:60]
        try:
            rows, summary = align_song(n, paths, a, Path(a.scratch) / slug)
        except subprocess.TimeoutExpired:
            rows, summary = None, {"ok": False, "reason": f"infer.py 超过 {a.timeout}s"}
        except Exception as e:
            rows, summary = None, {"ok": False, "reason": f"{type(e).__name__}: {e}"[:160]}
        if rows is None:
            summary["at"] = int(time.time())
            stats["songs"][n] = summary
            print(f"{n[:32]:<34} —  {summary['reason'][:48]}")
            continue
        lines_file = f"{slug}.lines.json"
        (lines_dir / lines_file).write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        summary["at"] = int(time.time())
        summary["lrc"] = paths["lrc"]
        summary["linesFile"] = lines_file
        stats["songs"][n] = summary
        print(f"{n[:32]:<34} {summary['lines']:>4} {summary['usable']:>4} "
              f"{('%+.2f' % summary['median']) if summary['median'] is not None else '—':>7} "
              f"{summary['iqr'] if summary['iqr'] is not None else '—':>5} {summary['within035']:>4}/{summary['usable']:>2} "
              f"{summary['confMedian']:>5}  {summary['verdict']}",
              flush=True)
        if a.all:
            for r in rows:
                print(f"    {r['line']:>3} 戳{r['stamp']:>7.2f} 音频{r['audio']:>7.2f} "
                      f"{r['delta']:+6.2f}  {r['text'][:20]}  {'' if r['usable'] else '← ' + r['why']}")
        if i % 3 == 0:
            stats_path.write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf-8")
    stats["at"] = int(time.time())
    stats_path.write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n汇总 → {stats_path}\n逐行明细 → {lines_dir}/<歌名>.lines.json")


if __name__ == "__main__":
    main()
