#!/usr/bin/env python3
"""把 TIFA 量出来的偏移写回 .lrc（默认只打印将要改什么，加 --write 才真动文件）。

两种改法：
  --shift 1.15        整首齐步平移（.lrc-audio.json 里判定「整首恒定偏移」的歌用它，shift 就是那个中位差）
  --from-lines X.json 逐行挪（判定「主体恒定+少数行漂移」「局部漂移」的歌用 lrc-tifa-align.py
                      落在 <产物目录>/.lrc-audio-lines/<歌名>.lines.json 的逐行明细）
                      只有 usable 的行有实测值；没测到的行用「它所在那一块（段）的中位」补，
                      不跨块插值——块头那几行本来就被对齐器贴着窗头摊开，中间没有直线可插。

安全：默认干跑，只输出「哪一行、原戳 → 新戳、差多少、这个数从哪来」。
--write 时先把原文件复制成 <lrc>.bak-YYYYmmdd-HHMMSS，改完再核对行数/正文没变、戳没倒退，才替换原文件。
带多时间戳的行（同一段词复用几处）在逐行模式下会跳过并提示，那种得手工决定。

用法：
  python3 tools/lrc-shift-apply.py <lrcPath> --shift 1.15 [--write]
  python3 tools/lrc-shift-apply.py <lrcPath> --from-lines <产物目录>/.lrc-audio-lines/xxx.lines.json [--write]
"""
import argparse
import json
import re
import shutil
import statistics
import sys
import time
from pathlib import Path

TAG = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
LYRIC_LINE = re.compile(r"^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$")
# 下面两个过滤条件必须与 lrc-tifa-align.py 的 parse_lrc 一模一样（连正则都抄它）：
# 逐行写回是按行号取 delta 的，这里少算/多算一行就会整批错行
HAS_TEXT = re.compile(r"[\w぀-ヿ一-鿿]")
CREDIT = re.compile(r"^\s*(作曲|作词|编曲|制作|监制|混音|母带|和声|吉他|钢琴|曲|词|歌词|"
                    r"music|lyrics|arrang(?:ement|er)|compose?(?:r)?|producer|mix(?:ing|er)?|recording)\s*[:：/]",
                    re.IGNORECASE)


def to_secs(mm, ss, cs):
    return int(mm) * 60 + int(ss) + int((cs or "0").ljust(3, "0")[:3]) / 1000.0


def fmt(t):
    if t < 0:
        raise ValueError(f"平移后出现负时间戳 {t:.2f}s")
    mm = int(t // 60)
    ss = int(t % 60)
    cc = int(round((t - int(t)) * 100))
    if cc == 100:
        cc, ss = 0, ss + 1
    if ss == 60:
        ss, mm = 0, mm + 1
    return f"[{mm:02d}:{ss:02d}.{cc:02d}]"


def shift_text(text, sec):
    """只动 [mm:ss.xx]；元数据行（[ti:] [by:] 等）里的方括号不匹配这个正则，原样保留"""
    return TAG.sub(lambda m: fmt(to_secs(m.group(1), m.group(2), m.group(3)) + sec), text)


def parse_raw(path):
    """按原始行给出 [{t, text, tags}]，与 lrc-tifa-align.parse_lrc 的行号同源（同一顺序取第一个戳）"""
    out = []
    for raw in Path(path).read_text(encoding="utf-8", errors="replace").splitlines():
        mt = LYRIC_LINE.match(raw.strip())
        if not mt:
            out.append(None)
            continue
        text = TAG.sub("", mt.group(4)).strip()
        ntags = len(TAG.findall(raw.strip()))
        out.append({"t": to_secs(mt.group(1), mt.group(2), mt.group(3)), "text": text, "tags": ntags})
    return out


def per_line_deltas(lines_json, n_parsed):
    """实测行用实测差值，没测到的行用「所在段（块）的中位」补——不跨块线性插值。

    改成这样是数据逼的：酸酸甜甜第 26/27/28 行是第二块的块头（对齐在那儿贴着窗头摊开，
    实测 −9.0/−9.68/−6.59 全被踢掉），按行号左右插值就会拿第 25 行那个离群实测值 (+2.19)
    当参照，给 26 行 +1.10、28 行 −1.09 ——一个都不对。块头那几行本来就没有可插的直线，
    能信的只有它所在段的中位。离本段中位太远（>1.5 s）的实测值同样改用段中位并标出来。
    """
    rows = json.loads(Path(lines_json).read_text(encoding="utf-8"))
    meas, block_of = {}, {}
    for r in rows:
        block_of.setdefault(r["line"], r["block"])
        if r.get("usable"):
            meas[r["line"]] = (float(r["delta"]), r["block"], r["conf"])
    if not meas:
        sys.exit("明细里没有一个 usable 的行，没法逐行挪")
    by_block = {}
    for ln, (d, b, _c) in meas.items():
        by_block.setdefault(b, []).append(d)
    bmed = {b: round(statistics.median(v), 2) for b, v in by_block.items() if len(v) >= 3}
    out = []
    for ln in range(1, n_parsed + 1):
        if ln in meas:
            d, b, conf = meas[ln]
            if b in bmed and abs(d - bmed[b]) > 1.5:
                out.append((bmed[b], f"实测 {d:+.2f} 离本段中位 {bmed[b]:+.2f} 太远（{d - bmed[b]:+.2f}s），"
                                     f"改用段中位，这行单独复核"))
            else:
                out.append((d, f"实测（块 {b}，置信 {conf}）"))
        elif block_of.get(ln) in bmed:
            b = block_of[ln]
            out.append((bmed[b], f"按段中位（{b} {bmed[b]:+.2f}s，本段 {len(by_block[b])} 行实测）"))
        else:
            out.append((0.0, f"所在段 {block_of.get(ln)} 实测太少，不动"))
    return out, len(meas)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("lrc", help="要改的 .lrc（用户曲库里的原文件）")
    ap.add_argument("--shift", type=float, help="整首平移秒数（正=戳往后挪）")
    ap.add_argument("--from-lines", help="lrc-tifa-align.py 的逐行明细 <歌名>.lines.json")
    ap.add_argument("--write", action="store_true", help="真的写回；不加只打印候选")
    ap.add_argument("--max-delta", type=float, default=6.0, help="单行挪超过这个秒数就拒绝（防插值发疯）")
    a = ap.parse_args()
    if (a.shift is None) == (a.from_lines is None):
        sys.exit("必须且只能给 --shift 或 --from-lines 其中一个")
    lrc = Path(a.lrc)
    if not lrc.is_file():
        sys.exit(f"没有 {lrc}")

    original = lrc.read_text(encoding="utf-8", errors="replace")
    raw = parse_raw(lrc)
    # 行号必须与 lrc-tifa-align.parse_lrc 同一口径（含署名行的过滤），否则逐行写回会整批错行
    kept = [i for i, x in enumerate(raw)
            if x is not None and x["text"] and HAS_TEXT.search(x["text"]) and not CREDIT.match(x["text"])]
    seq = [raw[i] for i in kept]
    n_parsed = len(kept)

    if a.shift is not None:
        deltas = [(a.shift, f"整首恒定 {a.shift:+.2f}s")] * n_parsed
        mode = f"整首平移 {a.shift:+.2f}s"
    else:
        deltas, n_meas = per_line_deltas(a.from_lines, n_parsed)
        mode = f"逐行（{n_meas}/{n_parsed} 行有实测，其余按所在段的中位补）"

    bad = [i for i, x in enumerate(seq) if x["tags"] > 1] if a.from_lines else []
    over = [i for i, (d, _) in enumerate(deltas) if abs(d) > a.max_delta]
    print(f"{lrc.name}  歌词行 {n_parsed}  {mode}")
    print("行   原戳      新戳      差值     依据")
    for i, k in enumerate(kept):
        d, why = deltas[i]
        old, new = raw[k]["t"], raw[k]["t"] + d
        flag = ""
        if i in bad:
            flag = "  ← 这行有多个时间戳，逐行模式跳过"
        if i in over:
            flag = f"  ← 超过 ±{a.max_delta}s，拒绝"
        if abs(d) < 0.02 and not flag:
            continue
        print(f"{i + 1:>3}  {fmt(old):>9}  {fmt(new):>9}  {d:+6.2f}  {why}{flag}")

    if not a.write:
        print("\n（干跑：没动文件。确认无误加 --write）")
        return

    # 生成新文本：整首模式直接整串替换；逐行模式按行替换，多时间戳/超幅度的行保持原样
    if a.shift is not None:
        new_text = shift_text(original, a.shift)
    else:
        skip = set(bad) | set(over)
        out_lines = original.splitlines()
        for i, k in enumerate(kept):
            if i in skip:
                continue
            d = deltas[i][0]
            if abs(d) < 0.005:
                continue
            out_lines[k] = shift_text(out_lines[k], d)
        new_text = "\n".join(out_lines) + ("\n" if original.endswith("\n") else "")

    tmp = lrc.with_suffix(lrc.suffix + ".new")
    tmp.write_text(new_text, encoding="utf-8")
    chk = parse_raw(tmp)
    chk_kept = [x for x in chk if x and x["text"] and HAS_TEXT.search(x["text"])]
    if len(chk_kept) != n_parsed:
        tmp.unlink()
        sys.exit(f"核对失败：改完歌词行 {len(chk_kept)}，原来 {n_parsed}，不写回")
    texts_before = [x["text"] for x in seq]
    texts_after = [x["text"] for x in chk_kept]
    if texts_before != texts_after:
        tmp.unlink()
        sys.exit("核对失败：正文有出入（时间戳之外的字符被改到了），不写回")
    ts = [x["t"] for x in chk_kept]
    if any(y < x - 0.001 for x, y in zip(ts, ts[1:])):
        tmp.unlink()
        sys.exit("核对失败：出现了戳倒退（时间戳不再单调不减），不写回")

    stamp = time.strftime("%Y%m%d-%H%M%S")
    bak = lrc.with_name(lrc.name + f".bak-{stamp}")
    shutil.copy2(lrc, bak)
    tmp.replace(lrc)
    print(f"\n已写回 {lrc}\n备份 {bak}\n（要回滚：cp {bak} {lrc}）")


if __name__ == "__main__":
    main()
