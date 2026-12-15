#!/usr/bin/env python3
"""用音频核对「相邻两小节到底是不是真的重复」。

输入（stdin，JSON）:
    {"audio": "/path/to/song.mp3",
     "windows": [[start, end], ...],     # 与乐谱小节一一对应（秒）
     "pairs":   [[i, j], ...],           # 要比较的小节下标（0 基）
     "tempo":   true}                    # 可选：顺便估计音频真实速度

输出（stdout，JSON）:
    {"pairs": [{"i": i, "j": j, "chroma": 0.93, "rms": 1.02,
                "pitchDiff": 4.2, "verdict": "repeat" | "suspicious" | "unknown"}, ...],
     "tempo": 166.5}                     # 仅当请求了 tempo

判据（两种，都算）：
  1. chroma：12 维音级分布的余弦相似度 + 响度比（粗筛，容易把"同和弦不同旋律"判成一样）
  2. contour：逐帧取 300–1200 Hz 最强谱峰当旋律轮廓，比较两节的轮廓差
     · 真反复 → 平均差接近 0 半音
     · 假重复（转写多写一节）→ 平均差通常 > 4 半音
     注意这是混音里的粗糙 f0，只用来判"这两节的旋律线是不是同一条"。

verdict:
  repeat      音频里这两节基本是同一段音乐 → 应当保留
  suspicious  音频明显不同 → 谱面这一节多半是多余的重复
  unknown     音频太轻/太短，无法判断

只依赖 numpy + ffmpeg（sheetsage2 环境里都有），不需要 librosa。
"""
from __future__ import annotations

import json
import subprocess
import sys

import numpy as np

SR = 22050
N_FFT = 4096


def load_audio(path: str, start: float, end: float) -> np.ndarray:
    """用 ffmpeg 解码出 [start, end) 的 mono 波形"""
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", f"{max(0.0, start):.3f}", "-t", f"{max(0.05, end - start):.3f}",
         "-i", path, "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
        capture_output=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode("utf-8", "ignore")[:200])
    return np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0


def features(x: np.ndarray) -> tuple[np.ndarray, float]:
    """返回 12 维音级分布（归一化后的 chroma）与整体 RMS"""
    if x.size < N_FFT:
        return np.zeros(12, dtype=np.float32), 0.0
    hop = N_FFT // 4
    win = np.hanning(N_FFT).astype(np.float32)
    frames = 1 + (x.size - N_FFT) // hop
    spec = np.empty((frames, N_FFT // 2 + 1), dtype=np.float32)
    for k in range(frames):
        seg = x[k * hop : k * hop + N_FFT] * win
        spec[k] = np.abs(np.fft.rfft(seg)).astype(np.float32)
    freqs = np.fft.rfftfreq(N_FFT, 1 / SR)
    # 只取音乐基频范围，并换算到音级（12 平均律）
    band = (freqs >= 55) & (freqs <= 2000)
    f = freqs[band]
    pitch = np.round(12 * np.log2(f / 440.0) + 69).astype(int) % 12
    mag = spec[:, band].sum(axis=0)
    chroma = np.zeros(12, dtype=np.float32)
    for pc in range(12):
        chroma[pc] = mag[pitch == pc].sum()
    norm = float(np.linalg.norm(chroma))
    if norm > 0:
        chroma /= norm
    rms = float(np.sqrt(np.mean(x ** 2)))
    return chroma, rms


def contour(x: np.ndarray, fmin: float = 300.0, fmax: float = 1200.0) -> list[float | None]:
    """逐帧取最强谱峰的音高（半音），得到粗糙的旋律轮廓"""
    if x.size < N_FFT:
        return []
    hop = N_FFT // 4
    win = np.hanning(N_FFT).astype(np.float32)
    freqs = np.fft.rfftfreq(N_FFT, 1 / SR)
    band = (freqs >= fmin) & (freqs <= fmax)
    if not band.any():
        return []
    idx = np.flatnonzero(band)
    pts: list[float | None] = []
    for k in range(0, x.size - N_FFT + 1, hop):
        spec = np.abs(np.fft.rfft(x[k : k + N_FFT] * win))
        local = spec[idx]
        peak = int(np.argmax(local))
        if local[peak] < 1e-3:
            pts.append(None)
            continue
        pts.append(69.0 + 12.0 * np.log2(freqs[idx[peak]] / 440.0))
    return pts


def contour_metrics(a: np.ndarray, b: np.ndarray, max_lag_frames: int = 6) -> tuple[float, float, int] | None:
    """返回 (最小平均音高差(半音), 对应接近率, 最优时移帧数)。

    小节边界不可能采样级精确：实测同一小节错开 50ms，直接比会差到 4~6 半音。
    所以对 ±max_lag_frames 帧（每帧 23ms）做时移搜索，取差异最小者。
    """
    ca, cb = contour(a), contour(b)
    if len(ca) < 8 or len(cb) < 8:
        return None
    best: tuple[float, float, int] | None = None
    for lag in range(-max_lag_frames, max_lag_frames + 1):
        if lag >= 0:
            xs, ys = ca[lag:], cb[: len(ca) - lag]
        else:
            xs, ys = ca[: lag], cb[-lag:]
        pairs = [(x, y) for x, y in zip(xs, ys) if x is not None and y is not None]
        if len(pairs) < 8:
            continue
        diffs = [abs(x - y) for x, y in pairs]
        cand = (float(np.mean(diffs)), float(np.mean([d < 1.0 for d in diffs])), lag)
        if best is None or cand[0] < best[0]:
            best = cand
    return best


def compare(a: np.ndarray, b: np.ndarray) -> dict:
    ca, ra = features(a)
    cb, rb = features(b)
    if ra < 1e-4 and rb < 1e-4:
        return {"chroma": 1.0, "rms": 1.0, "pitchDiff": 0.0, "closeRatio": 1.0, "verdict": "repeat"}
    chroma = float(np.dot(ca, cb))
    ratio = (rb + 1e-9) / (ra + 1e-9)

    metrics = contour_metrics(a, b)
    if metrics is None:
        # 轮廓取不到（太短/太轻）就退回只看 chroma
        verdict = "repeat" if chroma >= 0.93 and 0.6 <= ratio <= 1.6 else "unknown"
        return {"chroma": round(chroma, 4), "rms": round(ratio, 3), "verdict": verdict}
    mean_diff, close, lag = metrics
    # 时移搜索后的判据：同一段音乐轮廓差应接近 0
    if mean_diff <= 1.5 and close >= 0.6:
        verdict = "repeat"
    elif mean_diff >= 4.0:
        verdict = "suspicious"
    else:
        verdict = "unknown"
    return {"chroma": round(chroma, 4), "rms": round(ratio, 3), "pitchDiff": round(mean_diff, 2),
            "closeRatio": round(close, 3), "lagFrames": lag, "verdict": verdict}


def estimate_tempo(path: str, duration: float, bpm_lo: float = 100.0, bpm_hi: float = 210.0) -> float | None:
    """用重音包络自相关估计真实速度（每 30 秒一档取中位）"""
    hop = 256
    estimates = []
    t = 5.0
    while t + 20.0 < duration:
        raw = subprocess.run(
            ["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-t", "25", "-i", path,
             "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
            capture_output=True,
        ).stdout
        x = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        t += 40.0
        n = 2048
        if x.size < n * 4:
            continue
        frames = 1 + (x.size - n) // hop
        env = np.zeros(frames)
        prev = None
        for k in range(frames):
            mag = np.abs(np.fft.rfft(x[k * hop : k * hop + n] * np.hanning(n)))
            if prev is not None:
                env[k] = np.sum(np.maximum(mag - prev, 0))
            prev = mag
        env -= env.mean()
        dt = hop / SR
        best = None
        for bpm in np.arange(bpm_lo, bpm_hi, 0.25):
            lag = int(round(60.0 / (bpm * dt)))
            if lag < 2 or lag >= env.size - 2:
                continue
            score = float(np.dot(env[:-lag], env[lag:]))
            if best is None or score > best[0]:
                best = (score, float(bpm))
        if best:
            estimates.append(best[1])
    if not estimates:
        return None
    return float(np.median(estimates))


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": f"bad input: {exc}"}))
        return 2

    audio = payload.get("audio")
    windows = payload.get("windows") or []
    pairs = payload.get("pairs") or []
    if not audio or not windows:
        print(json.dumps({"error": "需要 audio 与 windows"}))
        return 2

    cache: dict[int, np.ndarray] = {}

    def window(index: int) -> np.ndarray:
        if index not in cache:
            s, e = windows[index]
            cache[index] = load_audio(audio, float(s), float(e))
        return cache[index]

    result: dict = {}
    if payload.get("tempo"):
        duration = float(payload.get("duration") or 0.0)
        if duration <= 0:
            duration = float(windows[-1][1]) if windows else 0.0
        bpm = estimate_tempo(audio, duration)
        if bpm:
            result["tempo"] = round(bpm, 1)

    out = []
    for i, j in pairs:
        try:
            item = {"i": int(i), "j": int(j)}
            item.update(compare(window(int(i)), window(int(j))))
            out.append(item)
        except Exception as exc:  # noqa: BLE001
            out.append({"i": int(i), "j": int(j), "verdict": "unknown", "error": str(exc)[:160]})

    result["pairs"] = out
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
