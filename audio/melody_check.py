#!/usr/bin/env python3
"""旋律线核对：CREPE 主导 f0 轨迹 vs 模型转写 lab，逐音查八度。

背景（2026-10-25 Taz 实测）：SheetSage2 会把伴奏里的高八度音当成旋律
（旋律 F3 + 伴奏 F4 同时在响，模型选了 F4）；Demucs stem 又分不开同类声源，
频谱带内能量会被伴奏带偏。CREPE 的主导 f0（每帧最强周期）+ 逐音中位数
对八度判断足够稳，且和听感一致。

用法：
    python melody_check.py <歌曲目录> --stem <other.wav|vocals.wav> [--range 8.0-11.0] [--json]

两种用法（2026-10-25 Taz 实测定型）：
- **定点核查**（推荐）：--range 给一个可疑乐句的时间窗，输出逐 100ms 主导 f0 轨迹。
  旋律在该句内通常占主导，判读和听感一致（Taz 争议音由此定案 F3）。
- **全曲盲扫**：不要 --range。⚠️ 误报率高（旋律非每帧主导，CREPE 会跟去伴奏），
  只当"哪里值得听"的粗筛，不要当判据。

输出：match / octave(±12) / different / no-signal；--json 出机器可读。
依赖：torchcrepe + soundfile（sheetsage2 环境已有）；stem 用
`python -m demucs -n htdemucs -o /tmp/sep <音频>` 现做（约 1.5 分钟/曲）。
"""
import argparse
import json
import sys
from pathlib import Path

NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]


def midi_name(m: float) -> str:
    m = int(round(m))
    return f"{NAMES[m % 12]}{m // 12 - 1}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("song_dir", help="产物目录（含 melody_full.lab）")
    ap.add_argument("--stem", required=True, help="Demucs 分离出的旋律侧 stem（other/vocals）")
    ap.add_argument("--lab", default="melody_full.lab")
    ap.add_argument("--conf", type=float, default=0.6, help="CREPE periodicity 门槛")
    ap.add_argument("--min-frames", type=int, default=4, help="判定至少需要的有声帧数")
    ap.add_argument("--range", help="只分析这段时间窗（秒，如 8.0-11.0）：定点核查模式，额外输出 f0 轨迹")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    song = Path(args.song_dir)
    lab = song / args.lab
    if not lab.exists():
        sys.exit(f"找不到 {lab}")

    import numpy as np
    import soundfile as sf
    import torch
    import torchcrepe

    notes = []
    for line in lab.read_text().splitlines():
        p = line.split()
        if len(p) >= 3:
            notes.append((float(p[0]), float(p[1]), int(p[2])))
    if not notes:
        sys.exit("lab 里没有音")

    audio, sr = sf.read(args.stem)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    hop = sr // 100  # 10ms 一帧
    x = torch.from_numpy(audio).float()[None]
    f0, pd = torchcrepe.predict(x, sr, hop, 70, 600, model="tiny", device="cpu",
                                batch_size=512, return_periodicity=True)
    f0 = np.where(pd[0].numpy() > args.conf, f0[0].numpy(), 0)

    rng = None
    if args.range:
        a, b = args.range.split("-")
        rng = (float(a), float(b))
        notes = [n for n in notes if n[1] > rng[0] and n[0] < rng[1]]

    results = []
    for start, end, midi in notes:
        i0, i1 = int(start * 100) + 2, max(int(end * 100) - 2, int(start * 100) + 3)
        frames = f0[i0:i1]
        voiced = frames[frames > 0]
        entry = {"start": round(start, 2), "end": round(end, 2), "midi": midi,
                 "voiced": int(len(voiced))}
        if len(voiced) < args.min_frames:
            entry["verdict"] = "no-signal"
        else:
            med = float(np.median(voiced))
            midi_c = 69 + 12 * np.log2(med / 440)
            entry["f0"] = round(med, 1)
            entry["midi_heard"] = round(midi_c, 1)
            diff = midi_c - midi
            if abs(diff) <= 0.6:
                entry["verdict"] = "match"
            elif abs(abs(diff) - 12) <= 1.5:
                entry["verdict"] = "octave"
                entry["suggest"] = midi + (12 if diff < 0 else -12)
            elif abs(diff) <= 1.5:
                entry["verdict"] = "near"  # 半音内：音高对、微调偏差
            else:
                entry["verdict"] = "different"
                entry["suggest"] = int(round(midi_c))
        results.append(entry)

    counts = {}
    for r in results:
        counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1
    if rng and not args.json:
        # 定点模式：先给逐 100ms 轨迹（比逐音判读更直观，伴奏入侵一眼可见）
        print(f"\nf0 轨迹（{rng[0]}–{rng[1]}s，置信度>{args.conf}）：")
        t = rng[0]
        while t < rng[1]:
            f = f0[int(t * 100)]
            m = 69 + 12 * np.log2(f / 440) if f > 0 else 0
            print(f"  {t:6.2f}s  {'--' if f == 0 else f'{f:6.1f}Hz {midi_name(m)}'}")
            t += 0.1
        print()

    if args.json:
        print(json.dumps({"stem": args.stem, "counts": counts, "notes": results},
                         ensure_ascii=False, indent=1))
        return 0

    print(f"lab: {args.lab}（{len(results)} 音）  stem: {args.stem}")
    print(f"判读: " + "  ".join(f"{k} {v}" for k, v in sorted(counts.items())))
    bad = [r for r in results if r["verdict"] in ("octave", "different")]
    if bad:
        print(f"\n可疑音 {len(bad)} 个（供 ⇄ 同步播放逐个复核）:")
        for r in bad:
            hint = f"  模型 {midi_name(r['midi'])} → 听到 {midi_name(r['midi_heard'])}"
            if r.get("suggest"):
                hint += f"（建议 {midi_name(r['suggest'])}）"
            print(f"  {r['start']:7.2f}-{r['end']:7.2f}s{hint}")
    else:
        print("\n没有可疑音。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
