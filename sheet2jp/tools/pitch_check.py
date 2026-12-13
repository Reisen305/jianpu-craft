#!/usr/bin/env python
"""用人声干声给 SheetSage2 的旋律逐音做音级裁决，并可选地修正 lab。

思路：
  1. （可选）用 Hybrid Demucs 分离人声干声；
  2. 对 melody_vocal.lab 里每个时长 ≥ --min-dur 的音，取中段 [25%, 80%] 每 50ms
     做一次自相关基频估计，只在置信度 > --min-conf 的帧上按音级投票；
  3. 票数够（≥ --min-votes）且众数占比够（≥ --min-share）才算「听清楚了」；
  4. 宣称的音级和模型不一致时，把该音**吸附到干声的音级**（保留模型的八度），
     写成 <out>/melody_vocal.lab，并输出逐音对照表。

用法：
  python tools/pitch_check.py --song "<歌曲输出目录>" --vocals /tmp/voc/vocals.npy \
      --out /tmp/fixed --report /tmp/fixed/report.json

  # 只诊断不改：加 --dry-run
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter

NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]


def read_lab(path):
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            p = line.split()
            if len(p) >= 3:
                rows.append([float(p[0]), float(p[1]), int(p[2])] + p[3:])
    rows.sort(key=lambda r: r[0])
    return rows


def load_vocals(path, sr_hint):
    import numpy as np

    if path.endswith(".npy"):
        return np.load(path).astype("float32"), sr_hint
    import torchaudio

    wav, sr = torchaudio.load(path)
    return wav.mean(0).numpy().astype("float32"), sr


def pitch_class_at(x, sr, t, win):
    """返回 (音级, 置信度)；置信度是自相关峰值归一化后的值。"""
    import numpy as np

    a = int((t - win / 2) * sr)
    b = int((t + win / 2) * sr)
    if a < 0 or b > len(x) or b - a < int(0.05 * sr):
        return None, 0.0
    y = x[a:b].astype("float64")
    y = y - y.mean()
    if float(np.sqrt((y ** 2).mean())) < 2e-3:
        return None, 0.0
    ac = np.correlate(y, y, "full")[len(y) - 1:]
    lo, hi = int(sr / 1000), int(sr / 150)
    seg = ac[lo:hi]
    if len(seg) < 5:
        return None, 0.0
    k = int(np.argmax(seg)) + lo
    conf = float(ac[k] / (ac[0] + 1e-12))
    hz = sr / k
    midi = 69 + 12 * np.log2(hz / 440)
    return int(round(midi)) % 12, conf


def analyse(args):
    x, sr = load_vocals(args.vocals, args.sr)
    lab = read_lab(os.path.join(args.song, "melody_vocal.lab"))
    win = args.win
    details = []
    for row in lab:
        s, e, pitch = row[0], row[1], row[2]
        d = e - s
        rec = {"start": round(s, 3), "dur": round(d, 3), "model": pitch,
               "modelPc": NAMES[pitch % 12], "verdict": "skip", "pc": None,
               "votes": 0, "share": 0.0, "suggest": None, "detail": ""}
        if d < args.min_dur:
            rec["detail"] = "太短"
            details.append(rec)
            continue
        votes = []
        t = s + d * 0.25
        while t < s + d * 0.80:
            pc, conf = pitch_class_at(x, sr, t, win)
            if pc is not None and conf > args.min_conf:
                votes.append(pc)
            t += args.hop
        rec["votes"] = len(votes)
        if len(votes) < args.min_votes:
            rec["detail"] = "票数不足（人声可能没唱/太轻）"
            details.append(rec)
            continue
        mode, cnt = Counter(votes).most_common(1)[0]
        share = cnt / len(votes)
        rec["pc"] = NAMES[mode]
        rec["share"] = round(share, 2)
        if mode == pitch % 12:
            rec["verdict"] = "ok"
            rec["detail"] = f"{NAMES[mode]} {cnt}/{len(votes)}"
        elif share >= args.min_share:
            delta = (mode - pitch % 12 + 6) % 12 - 6
            rec["verdict"] = "fix"
            rec["suggest"] = pitch + delta
            rec["detail"] = f"干声 {NAMES[mode]} {cnt}/{len(votes)}（{delta:+d} 半音）"
            if not args.dry_run and args.octave_guard:
                # 只允许 ±1 半音的改动，超过的算「判不准」，宁可不动
                if abs(delta) > args.octave_guard:
                    rec["verdict"] = "unsure"
                    rec["suggest"] = None
                    rec["detail"] += "，偏差过大判定为不可靠"
        else:
            rec["verdict"] = "unsure"
            rec["detail"] = f"干声众数 {NAMES[mode]} 只占 {cnt}/{len(votes)}"
        details.append(rec)

    fixed = []
    for row, rec in zip(lab, details):
        new = list(row)
        if rec["verdict"] == "fix" and rec["suggest"] is not None:
            new[2] = rec["suggest"]
        fixed.append(new)
    return lab, fixed, details


def main(argv=None):
    ap = argparse.ArgumentParser(description="用人声干声裁决/修正 SheetSage2 旋律音高")
    ap.add_argument("--song", required=True, help="歌曲输出目录（要能读到 melody_vocal.lab）")
    ap.add_argument("--vocals", required=True, help="人声干声（vocals.npy 或 wav）")
    ap.add_argument("--out", help="写出修正后的 melody_vocal.lab 到这个目录")
    ap.add_argument("--sr", type=int, default=44100, help="npy 的采样率")
    ap.add_argument("--min-dur", type=float, default=0.15)
    ap.add_argument("--win", type=float, default=0.09)
    ap.add_argument("--hop", type=float, default=0.05)
    ap.add_argument("--min-conf", type=float, default=0.5)
    ap.add_argument("--min-votes", type=int, default=3)
    ap.add_argument("--min-share", type=float, default=0.6)
    ap.add_argument("--octave-guard", type=int, default=2,
                    help="允许的最大修正幅度（半音），超过视为判不准；0=不限制")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--report", help="把逐音明细写成 json")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args(argv)

    lab, fixed, details = analyse(args)
    tally = Counter(d["verdict"] for d in details)
    judged = tally["ok"] + tally["fix"] + tally["unsure"]
    total = len(details)
    print(f"歌曲 {os.path.basename(args.song.rstrip('/'))}")
    print(f"  音符 {total} 个，可裁决 {judged} 个"
          f"（另 {tally['skip']} 个太短/无声）")
    if judged:
        print(f"  ✅ 一致 {tally['ok']}（{100 * tally['ok'] / judged:.1f}%）")
        print(f"  ✏️  需修正 {tally['fix']}（{100 * tally['fix'] / judged:.1f}%）")
        print(f"  ❓ 判不准 {tally['unsure']}")
    print(f"  修正后与干声一致率：{100 * (tally['ok'] + tally['fix']) / judged:.1f}%"
          if judged else "")

    fixes = [d for d in details if d["verdict"] == "fix"]
    if fixes:
        print("\n需要修正的音（按时间）:")
        for d in fixes:
            print(f"  {d['start']:7.2f}s  {NAMES[d['model'] % 12]:3s} → {NAMES[d['suggest'] % 12]:3s}"
                  f"（{d['detail']}）")
    if args.verbose:
        print("\n全部裁决:")
        for d in details:
            print(f"  {d['start']:7.2f}s {d['modelPc']:3s} [{d['verdict']:6s}] {d['detail']}")

    if args.out:
        os.makedirs(args.out, exist_ok=True)
        path = os.path.join(args.out, "melody_vocal.lab")
        with open(path, "w", encoding="utf-8") as fh:
            for r in fixed:
                fh.write(f"{r[0]:.6f}\t{r[1]:.6f}\t{r[2]}\n")
        print(f"\n修正后的 lab → {path}")
    if args.report:
        os.makedirs(os.path.dirname(args.report) or ".", exist_ok=True)
        with open(args.report, "w", encoding="utf-8") as fh:
            json.dump({"song": args.song, "tally": tally, "details": details},
                      fh, ensure_ascii=False, indent=1)
        print(f"明细 → {args.report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
