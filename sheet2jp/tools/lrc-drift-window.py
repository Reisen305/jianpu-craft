#!/usr/bin/env python3
"""只读：把「谱面 vs 音频」的最佳 lag 按时间窗算出来，用来归因逐行漂移到底是谁的锅。

逐行看 LRC 戳和谱面落位的差值时，有两种可能：① LRC 自己一行行不准；② 谱面时间轴相对音频有漂移，
落位本来就一会儿早一会儿晚。这脚本只问一件事：在某段时间窗里，把谱面的音挪多少秒最贴音频。
窗口的最佳 lag 一直 ≈ 0 → 谱面没问题，锅在 LRC；lag 曲线明显起伏 → 锅在谱面时间轴，改 LRC 也救不回来。

用法：lrc-drift-window.py <songDir> <audioPath> [窗口秒=20] [扫lag秒=5]
"""
import sys, os, json
import numpy as np
import librosa

SR, HOP, NB, FMIN, BPO = 22050, 512, 96, 32.7, 12


def bin_of(midi):
    f = 440.0 * 2 ** ((midi - 69) / 12.0)
    b = int(round(np.log2(max(f, FMIN) / FMIN) * BPO))
    return max(0, min(NB - 1, b))


def notes_of(path):
    out = []
    for line in open(path, encoding="utf-8"):
        p = line.split()
        if len(p) >= 3:
            try:
                s, e, m = float(p[0]), float(p[1]), float(p[2])
            except ValueError:
                continue
            conf = float(p[3]) if len(p) > 3 else 1.0
            if e - s >= 0.12 and conf >= 0.5:
                out.append((s, e, int(round(m))))
    return out


song, audio = sys.argv[1], sys.argv[2]
WIN = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0
SWEEP = float(sys.argv[4]) if len(sys.argv) > 4 else 5.0
lab = os.path.join(song, "melody_vocal.lab")
if not os.path.exists(lab):
    sys.exit(f"缺 {lab}")
notes = notes_of(lab)
if len(notes) < 40:
    sys.exit(f"可用音太少（{len(notes)}）")
y, sr = librosa.load(audio, sr=SR, mono=True)
C = np.abs(librosa.cqt(y, sr=sr, hop_length=HOP, fmin=FMIN, n_bins=NB, bins_per_octave=BPO))
C = C / (C.max() + 1e-9)
times = librosa.times_like(C, sr=SR, hop_length=HOP)
mean_bin = C.mean(axis=0)
lags = np.arange(-SWEEP, SWEEP + 1e-9, 0.05)


def ratio(sub, lag):
    tot, cnt = 0.0, 0
    for (s, e, m) in sub:
        i0 = max(0, int(np.searchsorted(times, s + lag)))
        i1 = min(len(times), int(np.searchsorted(times, e + lag)))
        if i1 - i0 < 2:
            continue
        col = mean_bin[i0:i1].mean()
        if col <= 1e-9:
            continue
        tot += float(C[bin_of(m), i0:i1].mean()) / col
        cnt += 1
    return tot / cnt if cnt else float("nan")


t_end = times[-1]
print(f"{os.path.basename(song)}  窗口 {WIN:.0f}s  扫 ±{SWEEP:.1f}s  可用音 {len(notes)}")
print("  窗口起      音数   最佳lag   R(lag)   R(0)    起伏    这段谁的问题")
worst = 0.0
for t0 in np.arange(0, t_end - WIN / 2, WIN):
    sub = [n for n in notes if n[0] >= t0 and n[0] < t0 + WIN]
    if len(sub) < 8:
        continue
    curve = np.array([ratio(sub, float(L)) for L in lags], dtype=float)
    if np.all(np.isnan(curve)):
        continue
    i = int(np.nanargmax(curve))
    lag, best, r0 = float(lags[i]), float(curve[i]), ratio(sub, 0.0)
    flat = (np.nanmax(curve) - np.nanmin(curve)) / (np.nanmax(curve) + 1e-9)
    if flat < 0.12:
        verdict = "曲线太平，判不了"
    elif abs(lag) <= 0.3:
        verdict = "谱面贴着音频 → 这段的锅在 LRC"
    else:
        verdict = f"谱面要挪 {lag:+.2f}s 才对得上 → 这段的锅在谱面时间轴"
        worst = max(worst, abs(lag))
    print(f"{t0:8.1f}s {len(sub):6}  {lag:+8.2f}  {best:7.3f} {r0:7.3f}  {flat:5.2f}   {verdict}")
print(f"→ 谱面需要挪的最大幅度 {worst:.2f}s；全程 ≈0 就说明逐行漂移来自 LRC，可以逐行改戳")
