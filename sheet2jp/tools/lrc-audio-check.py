#!/usr/bin/env python3
"""只读：音频裁判。判断「LRC 与谱面不一致」时，错的到底是哪一方。

做法：把谱面转写出的 melody_vocal.lab 逐音拿去在音频的 CQT 上取能量，
指标是「该音高 bin 的能量 ÷ 同一时刻全 bin 均值」的比值。
一定不要用原始能量比较不同 lag：把整段往后挪会落进副歌，原始能量必然变高，那是响度混淆不是对齐。
lag=0 就是最高点 → 谱面贴着音频，错的是 LRC，可以平移 LRC；
lag=中位差 才最高 → 谱面整体偏了，不能动 LRC。

用法：lrc-audio-check.py <lrc-offset.jsonl> <out.json> [--only 关键词 ...]
（输入来自 tools/lrc-offset-detect.mjs）
"""
import json, sys, os
import numpy as np
import librosa

SR, HOP, NB, FMIN, BPO = 22050, 512, 96, 32.7, 12


def bin_of(midi):
    f = 440.0 * 2 ** ((midi - 69) / 12.0)
    return max(0, min(NB - 1, int(round(np.log2(max(f, FMIN) / FMIN) * BPO))))


def note_lab(path):
    out = []
    for line in open(path, encoding="utf-8"):
        p = line.split()
        if len(p) < 3:
            continue
        try:
            s, e, m = float(p[0]), float(p[1]), float(p[2])
        except ValueError:
            continue
        if e - s >= 0.12 and (float(p[3]) if len(p) > 3 else 1.0) >= 0.5:
            out.append((s, e, int(round(m))))
    return out


rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8") if l.strip()]
outp = sys.argv[2]
only = sys.argv[sys.argv.index("--only") + 1:] if "--only" in sys.argv else []
res = []
for r in rows:
    name = r["name"]
    if only and not any(k in name for k in only):
        continue
    brief = {"name": name, "median": r.get("median"), "verdict": r.get("verdict"), "dir": r.get("dir")}
    audio, songdir = r.get("audio"), r.get("dir")
    if not audio or not os.path.exists(audio):
        res.append({**brief, "skip": "音频文件缺失"}); continue
    lab = os.path.join(songdir, "melody_vocal.lab") if songdir else None
    if not lab or not os.path.exists(lab):
        res.append({**brief, "skip": "无 melody_vocal.lab"}); continue
    notes = note_lab(lab)
    if len(notes) < 40:
        res.append({**brief, "skip": f"可用音太少({len(notes)})"}); continue
    y, sr = librosa.load(audio, sr=SR, mono=True)
    C = np.abs(librosa.cqt(y, sr=sr, hop_length=HOP, fmin=FMIN, n_bins=NB, bins_per_octave=BPO))
    C = C / (C.max() + 1e-9)
    times = librosa.times_like(C, sr=sr, hop_length=HOP)
    mean_bin = C.mean(axis=0)

    def ratio(lag):
        tot, cnt = 0.0, 0
        for (s, e, m) in notes:
            a, b = s + lag, e + lag
            if b <= times[0] or a >= times[-1]:
                continue
            i0 = max(0, int(np.searchsorted(times, a)))
            i1 = min(len(times), int(np.searchsorted(times, b)))
            if i1 - i0 < 2:
                continue
            col = mean_bin[i0:i1].mean()
            if col <= 1e-9:
                continue
            tot += float(C[bin_of(m), i0:i1].mean()) / col
            cnt += 1
        return tot / cnt if cnt else float("nan")

    span = times[-1] - times[0]
    lim = min(6.0, span * 0.2)
    lags = np.round(np.arange(-lim, lim + 1e-9, 0.05), 3)
    curve = np.array([ratio(float(L)) for L in lags], dtype=float)
    best_lag = float(lags[int(np.nanargmax(curve))])
    md = r.get("median") or 0.0
    r0, rmd = ratio(0.0), ratio(md)
    flat = float((np.nanmax(curve) - np.nanmin(curve)) / (np.nanmax(curve) + 1e-9))
    row = {**brief, "audio": audio, "notes": len(notes), "best_lag": round(best_lag, 2),
           "ratio_at_0": round(r0, 4), "ratio_at_median": round(rmd, 4), "flatness": round(flat, 4)}
    if flat < 0.12:
        row["conclusion"] = f"曲线太平（起伏 {flat:.2f}），音频分不出谁对，不动文件"
    elif abs(best_lag) <= 0.3:
        row["conclusion"] = "谱面贴着音频（lag 0 最匹配）→ 错的是 LRC，可以平移 LRC"
    elif abs(best_lag - md) <= 0.4:
        row["conclusion"] = f"音频要谱面整体挪 {best_lag:+.2f}s 才对得上 → 问题在谱面，不能动 LRC"
    else:
        row["conclusion"] = f"音频最匹配 lag={best_lag:+.2f}s，与两者都不符，判据不足以定论"
    res.append(row)
    print(f"{name[:30]:32} 音频lag={best_lag:+5.2f} R(0)={r0:.3f} R(median)={rmd:.3f} 起伏={flat:.2f}  {row['conclusion']}", flush=True)

json.dump(res, open(outp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("wrote", outp, len(res), "rows")
