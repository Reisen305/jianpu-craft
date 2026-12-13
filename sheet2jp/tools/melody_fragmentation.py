#!/usr/bin/env python
"""诊断 SheetSage2 旋律的两个固有问题，并给出可复现的证据。

  1. 「长音被拆成两个短音」 —— 同音高、零间隔的相邻音符对
  2. 「句末长音变短」     —— 音尾之后人声其实还在发同一个音

五个子命令：

  stats       只看 lab，统计同音高零间隔对的比例与时长形态（纯 Python，无依赖）
  audit       把全库的「同音高零间隔接合」按证据分档列成清单（只读 lab，不改排谱规则）
  align       拿人工修正的数字谱当基准，判定这些对里哪些是真重复、哪些是模型多切
  separate    用 Hybrid Demucs 分离人声干声（需要 torch + torchaudio）
  truncation  拿人声干声核对音尾是否被截短（需要 numpy + scipy）

用法示例：

  python tools/melody_fragmentation.py stats "/mnt/.../outputs/audio/sheetsage2"
  python tools/melody_fragmentation.py audit "/mnt/.../outputs/audio/sheetsage2" --out-dir /tmp/merge-audit
  python tools/melody_fragmentation.py align <模型.je.txt> <人工.je.txt> --song <歌曲目录>
  python tools/melody_fragmentation.py separate 歌.mp3 --out /tmp/voc
  python tools/melody_fragmentation.py truncation <歌曲目录> --vocals /tmp/voc/vocals.npy
"""
from __future__ import annotations

import argparse
import difflib
import glob
import json
import os
import re
import statistics
import sys
from collections import Counter

GAP_EPS = 0.01  # 小于 10ms 就当作「零间隔」


# ---------------------------------------------------------------- 读 lab

def read_notes(path):
    """melody_*.lab: start<TAB>end<TAB>pitch[<TAB>track]"""
    notes = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) < 3:
                continue
            notes.append((float(parts[0]), float(parts[1]), int(parts[2])))
    notes.sort()
    return notes


def read_times(path):
    """beat.lab / downbeat.lab 这类单列时间文件。"""
    out = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            parts = line.split()
            if parts:
                out.append(float(parts[0]))
    return out


# ---------------------------------------------------------------- 统计

def same_pitch_pairs(notes):
    """返回 [(索引, 时长1, 时长2)]：同音高且首尾相接的相邻对。"""
    out = []
    for i in range(len(notes) - 1):
        s1, e1, p1 = notes[i]
        s2, e2, p2 = notes[i + 1]
        if p1 == p2 and abs(s2 - e1) < GAP_EPS:
            out.append((i, round(e1 - s1, 3), round(e2 - s2, 3)))
    return out


def song_stats(song_dir):
    lab = os.path.join(song_dir, "melody_vocal.lab")
    if not os.path.exists(lab):
        lab = os.path.join(song_dir, "melody_full.lab")
    if not os.path.exists(lab):
        return None
    notes = read_notes(lab)
    if not notes:
        return None
    pairs = same_pitch_pairs(notes)
    shapes = Counter(f"{a}:{b}" for _, a, b in
                     [(i, d1, d2) for i, d1, d2 in pairs])
    equal = sum(1 for _, a, b in pairs if abs(a - b) < 0.02)
    bounded = sum(1 for i, _, _ in pairs
                  if i + 2 < len(notes) and notes[i + 2][0] - notes[i + 1][1] > 0.3)
    return {
        "song": os.path.basename(song_dir.rstrip("/")),
        "lab": os.path.basename(lab),
        "notes": len(notes),
        "pairs": len(pairs),
        "pair_ratio": round(len(pairs) / len(notes), 4),
        "equal_shaped": equal,
        "before_rest": bounded,
        "top_shapes": shapes.most_common(5),
    }


def cmd_stats(args):
    if os.path.basename(args.target.rstrip("/")).endswith(".lab"):
        rows = [song_stats(os.path.dirname(args.target.rstrip("/")))]
    elif os.path.exists(os.path.join(args.target, "melody_vocal.lab")):
        rows = [song_stats(args.target)]
    else:
        rows = [song_stats(d) for d in sorted(glob.glob(os.path.join(args.target, "*/")))
                if os.path.isdir(d)]
    rows = [r for r in rows if r]
    if not rows:
        print("没有找到 melody_*.lab", file=sys.stderr)
        return 1
    print(f"{'歌曲':40s} {'音符':>5s} {'同音高零间隔':>12s} {'占比':>7s} {'等长':>5s} {'后接休止':>8s}")
    for r in rows:
        print(f"{r['song'][:38]:40s} {r['notes']:5d} {r['pairs']:12d} "
              f"{100 * r['pair_ratio']:6.1f}% {r['equal_shaped']:5d} {r['before_rest']:8d}")
    if len(rows) == 1:
        print("\n最常见的时长形态（前半:后半 秒）:")
        for shape, cnt in rows[0]["top_shapes"]:
            print(f"  {shape:>14s} × {cnt}")
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------- 接合审计清单

def read_labeled(path):
    """`start<TAB>end<TAB>标签` 型 lab（chord.lab / structure.lab / beat.lab 的标签列）。"""
    rows = []
    if not os.path.exists(path):
        return rows
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) < 3:
                continue
            try:
                s, e = float(parts[0]), float(parts[1])
            except ValueError:
                continue
            rows.append((s, e, " ".join(parts[2:])))
    return rows


def read_beats(path):
    """beat.lab：`time<TAB>第几拍<TAB>分子<TAB>分母` → [(time, 拍序)]"""
    rows = []
    if not os.path.exists(path):
        return rows
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) < 2:
                continue
            try:
                rows.append((float(parts[0]), int(parts[1])))
            except ValueError:
                continue
    return rows


def label_at(rows, t):
    """时刻 t 上的标签（区间含头不含尾）。"""
    hit = None
    for s, e, lab in rows:
        if s - 0.02 <= t < e - 0.02:
            hit = lab
    return hit


def beat_at(beats, t):
    """t 落在第几拍（1＝强拍）。没有 beat.lab 时退回按小节线判断。"""
    hit = None
    for b, no in beats:
        if b <= t + 0.02:
            hit = no
        else:
            break
    return hit


def chains_of(notes):
    """把同音高、零间隔的相邻音符串成链：返回 [(起始下标, 链长)]。"""
    out = []
    i = 0
    while i < len(notes):
        j = i + 1
        while j < len(notes) and notes[j][2] == notes[j - 1][2] \
                and abs(notes[j][0] - notes[j - 1][1]) < GAP_EPS:
            j += 1
        if j - i >= 2:
            out.append((i, j - i))
        i = j
    return out


def audit_song(song_dir):
    """一首歌里所有接合（同音高、零间隔）连同它两边的证据，一行一个接合。

    返回 (接合行, 链长计数器)；链长按链计，接合按接合计，两者数量差 = 链数。
    """
    name = os.path.basename(song_dir.rstrip("/"))
    lab = os.path.join(song_dir, "melody_vocal.lab")
    if not os.path.exists(lab):
        lab = os.path.join(song_dir, "melody_full.lab")
    if not os.path.exists(lab):
        return [], Counter()
    notes = read_notes(lab)
    if not notes:
        return [], Counter()
    downbeats = read_times(os.path.join(song_dir, "downbeat.lab"))
    beats = read_beats(os.path.join(song_dir, "beat.lab"))
    chords = read_labeled(os.path.join(song_dir, "chord.lab"))
    sections = read_labeled(os.path.join(song_dir, "structure.lab"))
    sec_edges = [s for s, _, _ in sections] + [e for _, e, _ in sections]

    rows = []
    for start, k in chains_of(notes):
        merged = notes[start + k - 1][1] - notes[start][0]
        gap_before = notes[start][0] - notes[start - 1][1] if start > 0 else 99
        gap_after = (notes[start + k][0] - notes[start + k - 1][1]
                     if start + k < len(notes) else 99)
        for p in range(start, start + k - 1):
            s1, e1, p1 = notes[p]
            s2, e2, _ = notes[p + 1]
            t = e1
            both = [round(e1 - s1, 3), round(e2 - s2, 3)]
            plus, minus = [], []
            # 「该合」的证据
            if k >= 3:
                plus.append("链长≥3")
            if abs(both[0] - both[1]) < 0.06:
                plus.append("两段等长")
            if merged >= 1.2:
                plus.append("合并后≥1.2s")
            # 「该留两个音」的证据
            on_bar = any(abs(t - d) < 0.06 for d in downbeats) if downbeats else False
            if on_bar:
                minus.append("接合在小节线")
            elif beat_at(beats, t) == 1:
                minus.append("接合在强拍")
            if chords and label_at(chords, t - 0.05) != label_at(chords, t + 0.05):
                minus.append("接合处换和弦")
            if sec_edges and min(abs(t - e) for e in sec_edges) <= 0.35:
                minus.append("接合跨段落边界")
            rows.append({
                "song": name, "at": round(t, 2), "pitch": p1,
                "chain_start": round(notes[start][0], 2),
                "d1": both[0], "d2": both[1], "run": k, "merged": round(merged, 2),
                "句首": gap_before > 0.3, "句末": gap_after > 0.3,
                "plus": plus, "minus": minus,
                "verdict": ("倾向合" if plus and not minus else
                            "倾向留" if minus and not plus else
                            "有冲突" if plus and minus else "看不出新"),
            })
    return rows, Counter(k for _, k in chains_of(notes))


def cmd_audit(args):
    if os.path.exists(os.path.join(args.target, "melody_vocal.lab")) or \
            os.path.exists(os.path.join(args.target, "melody_full.lab")):
        dirs = [args.target]
    else:
        dirs = [d for d in sorted(glob.glob(os.path.join(args.target, "*/"))) if os.path.isdir(d)]
    rows = []
    chain_len = Counter()
    for d in dirs:
        song_rows, lens = audit_song(d)
        rows += song_rows
        chain_len.update(lens)
    if not rows:
        print("没有找到 melody_*.lab", file=sys.stderr)
        return 1

    print(f"扫描 {len(dirs)} 首，接合 {len(rows)} 处（同音高 + 零间隔；排谱现在一音一槽，"
          f"这 {len(rows)} 处全都写成两个音）\n")
    print("判定分布：")
    for v, c in Counter(r["verdict"] for r in rows).most_common():
        print(f"  {v:5s} {c:5d} 处 = {100 * c / len(rows):.1f}%")

    def tally(key):
        c = Counter()
        for r in rows:
            if not r[key]:
                c["（无）"] += 1
            for f in r[key]:
                c[f] += 1
        return c

    print("\n「该合」证据（可重叠）:  ", dict(tally("plus").most_common()))
    print("「该留」证据（可重叠）:  ", dict(tally("minus").most_common()))
    print(f"\n链长分布（按链数，全库共 {sum(chain_len.values())} 条链 / {len(rows)} 个接合）:",
          dict(sorted(chain_len.items())))
    print("合并后总时长分档（0.5s 一档）:", dict(sorted(
        Counter(f"{min(4, int(r['merged'] // 0.5)) * 0.5:.1f}s+" for r in rows).items())))

    fields = ["song", "at", "pitch", "chain_start", "d1", "d2", "run", "merged",
              "句首", "句末", "plus", "minus", "verdict"]
    os.makedirs(args.out_dir, exist_ok=True)
    tsv = os.path.join(args.out_dir, "merges.tsv")
    with open(tsv, "w", encoding="utf-8") as fh:
        fh.write("\t".join(fields) + "\n")
        for r in rows:
            fh.write("\t".join(str(";".join(v) if isinstance(v, list) else v) for v in
                               (r[f] for f in fields)) + "\n")
    print(f"\n全部 {len(rows)} 行清单 → {tsv}")

    # 一条链只报一次（取链上最长的接合），否则一长串接合会把榜单全占掉
    seen = {}
    for r in rows:
        key = (r["song"], r["chain_start"], r["pitch"])
        if key not in seen or r["merged"] > seen[key]["merged"]:
            seen[key] = r
    long = sorted(seen.values(), key=lambda r: -r["merged"])[:args.top]
    print(f"\n最该先看的 {len(long)} 条链（按合并后总时长，一条链只出现一次）:")
    print(f"  {'歌曲':26s} {'链起秒':>8s} {'音':>3s} {'本对两段秒':>13s} {'链':>3s} 证据")
    for r in long:
        ev = "＋".join(r["plus"]) + ("／－" + "、".join(r["minus"]) if r["minus"] else "")
        print(f"  {r['song'][:24]:26s} {r['chain_start']:8.2f} {r['pitch']:3d} "
              f"{r['d1']:6.2f}+{r['d2']:<6.2f} {r['run']:3d} {ev}")
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------- 用人工谱判定

DIGIT_RE = re.compile(r"[#b]?[1-7]")


def read_digits(path):
    """数字谱(je)里的音级序列。八度括号、空格、--- 都不参与比对。"""
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    for junk in ("(", ")", "（", "）", "【", "】"):
        text = text.replace(junk, "")
    return DIGIT_RE.findall(text)


def cmd_align(args):
    """模型 je 与人工 je 逐音对齐，判定同音高零间隔对的真伪。

    前提：模型 je 是从 lab 直接生成的（--je-from-lab），这样第 i 个数字 ↔ 第 i 个音符。
    """
    model = read_digits(args.model_je)
    user = read_digits(args.user_je)
    lab = os.path.join(args.song, "melody_vocal.lab")
    notes = read_notes(lab)
    if len(model) != len(notes):
        print(f"⚠️  模型数字谱 {len(model)} 个音 ≠ lab {len(notes)} 个音符；"
              f"请用 `--je-from-lab --notation fixed -f je` 重新生成后再对齐", file=sys.stderr)
        return 2

    matcher = difflib.SequenceMatcher(a=model, b=user, autojunk=False)
    pos = {}
    for block in matcher.get_matching_blocks():
        for k in range(block.size):
            pos[block.a + k] = block.b + k
    print(f"模型 {len(model)} 音 / 人工 {len(user)} 音 → 对齐 {len(pos)} 音 "
          f"({100 * len(pos) / len(model):.1f}%)")

    rows = []
    for i, d1, d2 in same_pitch_pairs(notes):
        a, b = pos.get(i), pos.get(i + 1)
        if a is None or b is None:
            verdict = "未对齐"
        elif b - a == 1:
            verdict = "真重复"      # 人工也写了两个音
        elif b == a:
            verdict = "模型多切"    # 人工只有一个音
        else:
            verdict = "模型漏音"    # 人工在这里还有别的音
        rows.append({"index": i, "at": round(notes[i][1], 2), "pitch": notes[i][2],
                     "d1": d1, "d2": d2, "verdict": verdict})

    tally = Counter(r["verdict"] for r in rows)
    print(f"同音高零间隔对 {len(rows)} 处：")
    for key in ("真重复", "模型多切", "模型漏音", "未对齐"):
        if tally.get(key):
            print(f"  {key:6s} {tally[key]:3d} 处 = {100 * tally[key] / len(rows):.0f}%")

    print("\n按「两段都至少这么长才合并」的阈值看还能剩下多少:")
    print("  阈值    幸存  真重复  多切  未对齐")
    for th in (0.0, 0.12, 0.15, 0.20, 0.25, 0.30):
        keep = [r for r in rows if r["d1"] >= th and r["d2"] >= th]
        if not keep:
            continue
        c = Counter(r["verdict"] for r in keep)
        print(f"  {th:.2f}s  {len(keep):5d}  {c.get('真重复', 0):6d}  "
              f"{c.get('模型多切', 0):4d}  {c.get('未对齐', 0):6d}")
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------- 人声分离

def cmd_separate(args):
    import numpy as np
    import torch
    import torchaudio

    bundle = torchaudio.pipelines.HDEMUCS_HIGH_MUSDB_PLUS
    model = bundle.get_model()
    wav, sr = torchaudio.load(args.audio)
    if wav.shape[0] > 1:
        wav = wav.mean(0, keepdim=True)
    if sr != bundle.sample_rate:
        wav = torchaudio.functional.resample(wav, sr, bundle.sample_rate)
    if wav.shape[0] == 1:
        wav = wav.repeat(2, 1)
    with torch.no_grad():
        out = model(wav.unsqueeze(0))          # (1, 4, 2, T) = drums, bass, other, vocals
    vocals = out[0, 3].mean(0, keepdim=True)
    if bundle.sample_rate != sr:
        vocals = torchaudio.functional.resample(vocals, bundle.sample_rate, sr)
    os.makedirs(args.out, exist_ok=True)
    np.save(os.path.join(args.out, "vocals.npy"), vocals[0].numpy())
    torchaudio.save(os.path.join(args.out, "vocals.wav"), vocals, sr)
    print(f"人声干声 → {args.out}/vocals.wav  ({vocals.shape[1] / sr:.1f}s @ {sr}Hz)")
    return 0


# ---------------------------------------------------------------- 音尾截短

def cmd_truncation(args):
    import numpy as np
    from scipy.signal import butter, hilbert, sosfilt

    path = args.vocals
    if path.endswith(".npy"):
        v = np.load(path).astype(np.float32)
        sr = args.sr
    else:
        import torchaudio
        wav, sr = torchaudio.load(path)
        v = wav.mean(0).numpy()
    notes = read_notes(os.path.join(args.song, "melody_vocal.lab"))

    def band_env(t0, t1, pitch):
        f0 = 440.0 * 2 ** ((pitch - 69) / 12.0)
        a, b = max(0, int(t0 * sr)), min(len(v), int(t1 * sr))
        if b - a < int(0.02 * sr):
            return None
        hi = min(f0 * 1.12, sr / 2 - 50)
        sos = butter(4, [f0 * 0.90 / (sr / 2), hi / (sr / 2)], btype="band", output="sos")
        env = np.abs(hilbert(sosfilt(sos, v[a:b].astype(np.float64))))
        k = max(1, int(0.015 * sr))
        return np.convolve(env, np.ones(k) / k, mode="same")

    keep_ratios, detail = [], []
    for i, (s, e, p) in enumerate(notes[:-1]):
        gap = notes[i + 1][0] - e
        if gap < args.min_gap or (e - s) < args.min_note:
            continue
        mid = band_env(s + (e - s) * 0.4, s + (e - s) * 0.6, p)
        # 音尾窗口的上界必须卡在下一个音的起音之前：
        # 下一句的爆破音会漏进窄带，把「正常收声」误判成「还在唱」。
        hi = min(e + args.window, notes[i + 1][0] - 0.09)
        tail = band_env(e + 0.05, hi, p)
        if mid is None or tail is None:
            continue
        base = float(np.median(mid)) + 1e-12
        ratio = float(np.mean(tail)) / base
        keep_ratios.append(ratio)
        detail.append({"at": round(e, 2), "pitch": p, "dur": round(e - s, 2),
                       "rest": round(gap, 2), "residual": round(ratio, 3)})

    if not keep_ratios:
        print("没有符合条件（音尾之后接休止）的音符", file=sys.stderr)
        return 1
    arr = np.array(keep_ratios)
    print(f"音尾后接休止（≥{args.min_gap}s）且本身≥{args.min_note}s 的音：{len(arr)} 个")
    print("音尾之后该音高上的残余能量 / 本音基准（窗口已排除下一个音的起音）：")
    print(f"  中位 {np.median(arr):.2f}")
    for th in (0.7, 0.5, 0.35, 0.2):
        print(f"  >{th:<4} {int((arr > th).sum()):3d} 个 = {100 * (arr > th).mean():.0f}%")
    worst = sorted(detail, key=lambda d: -d["residual"])[:8]
    print("\n残余最高的 8 个（逐个看包络确认：起音泄漏 vs 正常收声 vs 真截短）:")
    for d in worst:
        print(f"  {d['at']:7.2f}s  p={d['pitch']} 音长{d['dur']:.2f}s 后接休止{d['rest']:.2f}s "
              f"→ 残余 {d['residual']:.2f}")
    if args.json:
        print(json.dumps(detail, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description="SheetSage2 旋律拆音/截短诊断")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("stats", help="统计同音高零间隔对（纯 Python）")
    p.add_argument("target", help="歌曲目录 / 输出根目录 / 某个 .lab")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_stats)

    p = sub.add_parser("audit", help="把同音高零间隔接合按证据分档列成清单（只读）")
    p.add_argument("target", help="歌曲目录 / 输出根目录")
    p.add_argument("--out-dir", default="/tmp/merge-audit", help="清单 TSV 落盘目录")
    p.add_argument("--top", type=int, default=25, help="打印最该先看的几处")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_audit)

    p = sub.add_parser("align", help="用人工修正的数字谱判定真伪")
    p.add_argument("model_je", help="模型生成 .je.txt（--je-from-lab --notation fixed）")
    p.add_argument("user_je", help="人工修正的 .je.txt")
    p.add_argument("--song", required=True, help="歌曲输出目录（要能读到 melody_vocal.lab）")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_align)

    p = sub.add_parser("separate", help="Hybrid Demucs 分离人声干声")
    p.add_argument("audio")
    p.add_argument("--out", default="voc")
    p.set_defaults(func=cmd_separate)

    p = sub.add_parser("truncation", help="用干声核对音尾是否被截短")
    p.add_argument("song", help="歌曲输出目录")
    p.add_argument("--vocals", required=True, help="vocals.npy 或 vocals.wav")
    p.add_argument("--sr", type=int, default=44100, help=".npy 的采样率（默认 44100）")
    p.add_argument("--window", type=float, default=0.30)
    p.add_argument("--min-gap", type=float, default=0.30)
    p.add_argument("--min-note", type=float, default=0.25)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_truncation)

    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
