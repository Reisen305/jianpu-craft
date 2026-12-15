#!/usr/bin/env python3
"""八度仲裁：模型把某个乐句整体抬高（或压低）一个八度时，用音频把它按回去。

为什么单做八度
--------------
`问题梳理与改进方向.md` 2.4 已经证明：拿音频去**逐音修正音级**比模型差得多
（干声裁决 69.7% vs 模型 100%）。但**八度**是另一个问题：候选只有 3 个
（n-24 / n-12 / n / n+12），而且音频里的谐波结构对此非常敏感 —— 这是可判的。

两条关键设计（都是踩过坑才加的）
--------------------------------
1. **必须在「旋律 stem」上判，不能用混音。** 混音里伴奏的低八度音会把
   「低八度的基频」证据喂满，导致系统性往下改：实测在凰华（模型大体正确、参考谱对照
   81.1%）的混音上，朴素规则想改 24% 的音；换成 stem 后应该安静。
2. **按「段」判，不按单音判。** 模型的八度错误是**成段**的（解码器沿同一条音域轨迹走），
   单音证据噪声很大。所以先在每个音上算 4 个候选的得分，再用滑窗投票决定这一小段的
   整体偏移，最后只在「证据压倒性」时才动手。

用法
----
  # 先分离（只需一次；instrumental 曲用 no_vocals，歌曲用 vocals）
  python -m demucs --two-stems=vocals -n htdemucs -d cpu -o /tmp/sep 曲子.mp3

  # 看建议（不改文件）
  python tools/audio/octave_check.py <歌曲目录>/melody_instrumental.lab \
      --stem /tmp/sep/htdemucs/曲子/no_vocals.wav

  # 给整张简谱换调号/八度前先确认：--apply 会写出修正后的 lab
  python tools/audio/octave_check.py ... --apply corrected.lab

  # 用乐器音域硬约束（超出就整八度折回）
  python tools/audio/octave_check.py ... --range C4-C7

判据（与实现一致）
------------------
* 单音：候选 d 的得分 = 基频 bin 幅度 × 惩罚
  （低八度基频比它强 → ×0.15，说明真基频更低；高八度基频比它强 1.6 倍 → ×0.5）
* 段：滑窗 8 个音投票；要满足「≥75% 的音投同一个 d≠0」且「窗口内该候选平均得分
  ≥ 模型候选的 3 倍」才判这一段整体偏移；否则保持原样
* 音域：`--range` 给出的上下限是硬约束，越界先按整八度折回再判
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np

SHIFTS = (-24, -12, 0, 12)
NONE = "C C# D D# E F F# G G# A A# B".split()


def midi_name(m: int) -> str:
    return f"{NONE[m % 12]}{m // 12 - 1}"


def name_to_midi(name: str) -> int:
    """C4 / F#5 / Bb3 → MIDI"""
    name = name.strip()
    letter = name[0].upper()
    i = 1
    acc = 0
    while i < len(name) and name[i] in "#b":
        acc += 1 if name[i] == "#" else -1
        i += 1
    octave = int(name[i:])
    base = {c: 0 for c in NONE}
    for k, n in enumerate(NONE):
        base[n[0]] = k if len(n) == 1 else base.get(n[0], 0)
    semis = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[letter]
    return 12 * (octave + 1) + semis + acc


def load_wav(path: str):
    """单声道 float32 + 采样率。

    torch 2.11 起 `torchaudio.load` 默认走 torchcodec（`venv-rocm10` 没装，直接
    ImportError），所以按 sphn（demucs 自带）→ torchaudio → 标准库 wave 依次降级，
    任何一条能读就不至于让整条仲裁断在解码上。
    """
    path = str(path)
    try:
        import sphn

        x, sr = sphn.read(path)
        x = np.asarray(x, dtype=np.float32)
        if x.ndim > 1:
            x = x.mean(axis=0)
        return x, int(sr)
    except Exception:
        pass
    try:
        import torchaudio

        x, sr = torchaudio.load(path)
        if x.shape[0] > 1:
            x = x.mean(dim=0, keepdim=True)
        return x.squeeze(0).numpy(), int(sr)
    except Exception:
        pass
    import wave

    with wave.open(path, "rb") as w:
        sr, width, chans = w.getframerate(), w.getsampwidth(), w.getnchannels()
        raw = w.readframes(w.getnframes())
    if width == 2:
        a = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        v = np.where(v >= 1 << 23, v - (1 << 24), v)
        a = (v / float(1 << 23)).astype(np.float32)
    elif width == 4:
        a = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise SystemExit(f"不支持的 wav 位深：{width * 8}bit")
    if chans > 1:
        a = a.reshape(-1, chans).mean(axis=1)
    return a, int(sr)


def load_lab(path: str) -> list[tuple[float, float, int]]:
    rows = []
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        p = line.split()
        if len(p) < 3:
            continue
        try:
            rows.append((float(p[0]), float(p[1]), int(float(p[2]))))
        except ValueError:
            continue
    return rows


def _mag_at(S, df, f):
    if f <= 20 or f >= len(S) * df * 0.98:
        return 0.0
    k = int(round(f / df))
    return float(S[max(0, k - 2):k + 3].max())


def candidate_scores(seg: np.ndarray, sr: int, midi: int) -> dict[int, float]:
    n = len(seg)
    S = np.abs(np.fft.rfft(seg * np.hanning(n)))
    df = sr / n
    out = {}
    for d in SHIFTS:
        f0 = 440.0 * 2 ** ((midi + d - 69) / 12)
        a = _mag_at(S, df, f0)
        sub = _mag_at(S, df, f0 / 2)
        up = _mag_at(S, df, f0 * 2)
        pen = 1.0
        if sub > 0.75 * a:
            pen *= 0.15          # 更低八度才是真基频
        if up > 1.6 * a:
            pen *= 0.5           # 高八度比它强 → 可能该往上
        out[d] = a * pen
    return out


def analyze(rows, x, sr, lo, hi, win=8, vote=0.9, margin=5.0):
    """返回 (每音证据, 分段偏移列表)

    判据刻意定得很严：八度改错比不改更糟（会把对的音改坏），所以要「整段一致 + 证据压倒」。

    * vote：窗口内投同一个非零偏移的比例（默认 0.9 —— 实测 0.75 会在证据掺混的段落误报）
    * margin：窗口内「候选得分 / 模型候选得分」的**中位数**倍数（默认 5；
      真实的八度错误实测在 50~200 倍，掺混段落只有个位数）
    """
    ev = []
    for s, e, m in rows:
        c = int((s + e) / 2 * sr)
        seg = x[max(0, c - sr // 25): c + sr // 25]
        if len(seg) < 64:
            ev.append((s, m, {d: 0.0 for d in SHIFTS}))
            continue
        ev.append((s, m, candidate_scores(seg, sr, m)))

    # 音域约束记成「逐音允许的整八度折回量」，后面只对越界的音单独用，不影响整段判读
    allowed = {}
    for i, (s, m, sc) in enumerate(ev):
        m2 = m
        if lo is not None:
            while m2 < lo:
                m2 += 12
        if hi is not None:
            while m2 > hi:
                m2 -= 12
        allowed[i] = m2 - m

    # 滑窗投票
    segs = []
    n = len(ev)
    i = 0
    while i < n:
        j = min(n, i + win)
        window = ev[i:j]
        if len(window) < 3:
            segs.append((i, j, 0))
            i = j
            continue
        votes = Counter()
        for s, m, sc in window:
            best = max(sc, key=lambda d: sc[d]) if sc[0] > 0 else 0
            if sc[0] <= 0:
                best = max(sc, key=lambda d: sc[d]) if max(sc.values()) > 0 else 0
            votes[best] += 1
        d_top, c_top = votes.most_common(1)[0]
        if d_top != 0 and c_top / len(window) >= vote and len(window) >= 5:
            # 逐音裕度（候选 / 模型）取中位数：要求整段都是压倒性证据，而不是平均被几个音带飞
            ratios = []
            for s, m, sc in window:
                base = max(sc[0], 0.5)
                ratios.append(sc[d_top] / base)
            if float(np.median(ratios)) >= margin:
                segs.append((i, j, d_top))
                i = j
                continue
        segs.append((i, j, 0))
        i = j

    # 段边界外扩：判读是按窗口投票出来的，边界上的音容易被落下
    # （实测琴之翼 22.8s 那个 F7 就在段尾之外没被修正）。用逐音证据把边界向外撑，
    # 只要相邻音的「候选/模型」裕度也够，就一并算进来。
    def note_supports(k: int, d: int) -> bool:
        sc = ev[k][2]
        return sc[d] > 0 and sc[d] / max(sc[0], 0.5) >= margin

    extended = []
    for a, b, d in segs:
        if d != 0:
            while a - 1 >= 0 and note_supports(a - 1, d):
                a -= 1
            while b < len(ev) and note_supports(b, d):
                b += 1
        extended.append((a, b, d))
    # 外扩后可能相邻段重叠：非零段优先，零段让位
    fixed = []
    for a, b, d in extended:
        if fixed and a < fixed[-1][1]:
            if d != 0 and fixed[-1][2] == 0:
                fixed[-1] = (fixed[-1][0], a, 0)
            elif d == 0:
                continue
        fixed.append((a, b, d))
    # 合并相邻同偏移
    merged = []
    for a, b, d in fixed:
        if merged and merged[-1][2] == d:
            merged[-1] = (merged[-1][0], b, d)
        else:
            merged.append((a, b, d))
    return ev, merged


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="用音频仲裁模型旋律的八度（按段判，不按单音判）")
    ap.add_argument("lab", help="melody_*.lab")
    ap.add_argument("--stem", required=True,
                    help="该曲的旋律 stem（demucs 的 no_vocals.wav / vocals.wav / other.wav）")
    ap.add_argument("--range", default=None, help="乐器音域，如 C4-C7（超出按整八度折回）")
    ap.add_argument("--window", type=int, default=8, help="滑窗音数（默认 8）")
    ap.add_argument("--vote", type=float, default=0.75, help="窗口内共识比例门槛")
    ap.add_argument("--margin", type=float, default=3.0, help="候选得分相对模型的倍数门槛")
    ap.add_argument("--apply", default=None, help="把修正后的 lab 写到这里")
    ap.add_argument("--midi", default=None,
                    help="同时修正 notation/song_melody.mid（按音序号 1:1 对齐，校验不过会拒绝）。"
                         "注：rebuild_abc.py 重建 score.abc 的路线随 base 引擎退役（2026-10-24，"
                         "归档于 <AI>/_backup-241024），refined 产物走 lab 路径无需它")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    lo = hi = None
    if args.range:
        try:
            a, b = args.range.split("-")
            lo, hi = name_to_midi(a), name_to_midi(b)
        except Exception:
            raise SystemExit(f"--range 格式应为 C4-C7，收到 {args.range!r}")

    rows = load_lab(args.lab)
    if not rows:
        raise SystemExit(f"{args.lab} 里没有音符")
    x, sr = load_wav(args.stem)

    ev, segs = analyze(rows, x, sr, lo, hi, args.window, args.vote, args.margin)

    print(f"lab: {args.lab}（{len(rows)} 音）")
    print(f"旋律 stem: {args.stem}（{len(x)/sr:.1f}s）")
    if args.range:
        print(f"音域约束: {args.range}（MIDI {lo}~{hi}）")
    print()
    changed = sum(b - a for a, b, d in segs if d != 0)
    print(f"判读：{len(segs)} 段，其中 {sum(1 for _,_,d in segs if d)} 段需要整体偏移，影响 {changed} 音")
    print(f"{'时间范围':>18}{'音数':>6}{'偏移':>7}")
    for a, b, d in segs:
        if d == 0:
            continue
        print(f"{rows[a][0]:8.1f}s–{rows[b-1][1]:7.1f}s{b-a:6d}{d:+7d}")
        lo_m = min(rows[k][2] for k in range(a, b)) + d
        hi_m = max(rows[k][2] for k in range(a, b)) + d
        print(f"{'':18}修正后音域 {midi_name(lo_m)}–{midi_name(hi_m)}")

    if args.apply:
        out = []
        folded = 0
        for i, (s, e, m) in enumerate(rows):
            d = 0
            for a, b, dd in segs:
                if a <= i < b:
                    d = dd
                    break
            m2 = m + d
            # 音域硬约束：越界按整八度折回（只动越界的音，优先往音域内折）
            if lo is not None or hi is not None:
                before = m2
                guard = 0
                while guard < 4 and ((lo is not None and m2 < lo) or (hi is not None and m2 > hi)):
                    m2 += 12 if (lo is not None and m2 < lo) else -12
                    guard += 1
                if m2 != before:
                    folded += 1
            out.append(f"{s:.6f}\t{e:.6f}\t{m2}")
        Path(args.apply).write_text("\n".join(out) + "\n", encoding="utf-8")
        print(f"\n已写出：{args.apply}")
        if lo is not None or hi is not None:
            print(f"音域折回：{folded} 个音越界，已按整八度折回音域内")

        if args.midi:
            import pretty_midi
            # 序号 1:1 映射：MIDI 的音高序列必须和 lab 完全一致，否则拒绝
            pm = pretty_midi.PrettyMIDI(args.midi)
            notes = sorted((n for ins in pm.instruments for n in ins.notes),
                           key=lambda n: (n.start, n.pitch))
            if len(notes) != len(rows):
                raise SystemExit(f"MIDI 音符数 {len(notes)} ≠ lab {len(rows)}，拒绝按序号映射")
            bad = sum(1 for n, (_, _, m) in zip(notes, rows) if n.pitch != m)
            if bad:
                raise SystemExit(f"MIDI 与 lab 有 {bad} 个音对不上，拒绝按序号映射")
            changed = 0
            for line, n, (_, _, m) in zip(out, notes, rows):
                m2 = int(line.split("\t")[2])
                if m2 != m:
                    n.pitch = m2
                    changed += 1
            pm.write(args.midi)
            print(f"已修正 MIDI：{args.midi}（{changed} 个音）")
            print("  （base 引擎已退役：refined 产物改 lab 后重排简谱即可，无需重建 ABC）")
    if args.json:
        print(json.dumps([dict(start=rows[a][0], end=rows[b - 1][1], notes=b - a, shift=d)
                          for a, b, d in segs], ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
