#!/usr/bin/env python3
"""从演奏级/量化级 MIDI 中提取可写进 jpFun `@tempoCurve` 的速度锚点。

速度曲线只在指定拍位区间 [start_qn, end_qn] 内采样，区间以四分音符（QN）计。
每个锚点取前后 `window_qn` 范围内的平均 BPM（窗口在区间端点处截断），
再把结果四舍五入到 `decimals` 位小数。相邻锚点之间由 jpFun 做线性 BPM 插值。
"""
from __future__ import annotations

from pathlib import Path
from typing import Iterable

import mido


def _tempo_events(mid: mido.MidiFile) -> list[tuple[int, int]]:
    """返回 (绝对 tick, 从该 tick 起生效的 tempo 微秒数) 列表。"""
    events: list[tuple[int, int]] = []
    abs_tick = 0
    for msg in mido.merge_tracks(mid.tracks):
        abs_tick += msg.time
        if msg.type == "set_tempo":
            events.append((abs_tick, int(msg.tempo)))
    return events


def tick_to_seconds(
    mid: mido.MidiFile,
    tick: int,
    events: Iterable[tuple[int, int]] | None = None,
) -> float:
    if events is None:
        events = _tempo_events(mid)
    tpq = mid.ticks_per_beat
    sec = 0.0
    prev = 0
    cur = 500000
    for tk, tp in events:
        if tk >= tick:
            break
        if tk > prev:
            sec += mido.tick2second(tk - prev, tpq, cur)
            prev = tk
        cur = tp
    return sec + mido.tick2second(tick - prev, tpq, cur)


def read_midi_meta(midi_path: str | Path) -> dict:
    """读取 MIDI 中第一个调号/拍号，供 jpFun 谱头使用。"""
    mid = mido.MidiFile(str(midi_path))
    key = None
    time_sig = None
    for track in mid.tracks:
        for msg in track:
            if msg.type == "key_signature" and key is None:
                key = msg.key
            elif msg.type == "time_signature" and time_sig is None:
                time_sig = (int(msg.numerator), int(msg.denominator))
            if key is not None and time_sig is not None:
                return {"key": key, "time_signature": time_sig}
    return {"key": key, "time_signature": time_sig}


def extract_tempo_anchors(
    midi_path: str | Path,
    start_qn: float,
    end_qn: float,
    *,
    window_qn: float = 1.5,
    step_qn: float = 0.5,
    decimals: int = 1,
    start_bpm: float | None = None,
) -> list[float]:
    """从 `midi_path` 的 [start_qn, end_qn] 提取等距 BPM 锚点。

    `step_qn` 只用于决定锚点数量（四舍五入），锚点仍等距铺满整个区间，
    因此与 jpFun `@tempoCurve(from, to, 文本, ...相对偏移)` 按控制点等分区间、
    逐段线性变速的语义一致。
    """
    if start_qn < 0 or not (end_qn > start_qn):
        raise ValueError("需要 0 <= start_qn < end_qn")
    if step_qn <= 0:
        raise ValueError("step_qn 必须大于 0")
    if window_qn <= 0:
        raise ValueError("window_qn 必须大于 0")

    mid = mido.MidiFile(str(midi_path))
    tpq = mid.ticks_per_beat
    events = _tempo_events(mid)

    span = float(end_qn) - float(start_qn)
    intervals = max(1, int(round(span / step_qn)))
    anchors: list[float] = []
    for i in range(intervals + 1):
        q = start_qn + span * i / intervals
        a = max(start_qn, q - window_qn)
        b = min(end_qn, q + window_qn)
        if b - a < 0.25:
            a, b = start_qn, end_qn
        t0 = tick_to_seconds(mid, int(round(a * tpq)), events)
        t1 = tick_to_seconds(mid, int(round(b * tpq)), events)
        if t1 <= t0:
            anchors.append(float(start_bpm if start_bpm is not None else 60.0))
        else:
            anchors.append(round(60.0 * (b - a) / (t1 - t0), decimals))
    if start_bpm is not None:
        anchors[0] = float(start_bpm)
    return anchors


def fit_tempo_curve(beats: list[float], *, decimals: int = 3, smoothness: float = 0.1) -> list[float]:
    """由逐拍时间点反推 `@tempoCurve` 锚点的 BPM 列表。

    jpFun 在等距 QN 锚点之间线性插值 BPM；这里在最小二乘意义下拟合每个锚点的
    BPM，使积分得到的逐拍时间尽量贴近给定拍点，同时用 `smoothness` 惩罚相邻
    锚点的剧烈跳变。纯 numpy 实现（有限差分 + Levenberg–Marquardt）。
    """
    import numpy as np

    arr = np.asarray(beats, dtype=float)
    if arr.ndim != 1 or len(arr) < 2:
        raise ValueError("beats 至少需要 2 个拍点时间")
    dt = np.diff(arr)
    if np.any(dt <= 0):
        raise ValueError("beats 必须严格递增")
    n = len(arr)
    target = arr - arr[0]

    def seg_seconds(x: np.ndarray) -> np.ndarray:
        b = np.exp(x)
        d = b[1:] - b[:-1]
        same = np.abs(d) < 1e-9
        out = np.empty(n - 1, dtype=float)
        out[same] = 60.0 / b[:-1][same]
        out[~same] = 60.0 * np.log(b[1:][~same] / b[:-1][~same]) / d[~same]
        return out

    def residual(x: np.ndarray) -> np.ndarray:
        times = np.concatenate([[0.0], np.cumsum(seg_seconds(x))])
        out = [(times - target)[1:]]
        if smoothness > 0:
            out.append(smoothness * np.diff(x))
        return np.concatenate(out)

    # 初值：每拍取相邻两拍间隔的平均速度
    init = np.array(
        [60.0 / np.mean(dt[max(0, i - 1) : min(len(dt), i + 1)]) for i in range(n)],
        dtype=float,
    )
    x = np.log(init)
    r = residual(x)
    lam = 1e-3
    for _ in range(25):
        jac = np.empty((len(r), n), dtype=float)
        eps = 1e-6
        for j in range(n):
            xp = x.copy()
            xp[j] += eps
            jac[:, j] = (residual(xp) - r) / eps
        try:
            dx = np.linalg.solve(jac.T @ jac + lam * np.eye(n), -jac.T @ r)
        except np.linalg.LinAlgError:
            lam *= 10
            continue
        xn = x + dx
        rn = residual(xn)
        if float(rn @ rn) < float(r @ r):
            x, r = xn, rn
            lam = max(lam * 0.3, 1e-9)
            if float(np.max(np.abs(dx))) < 1e-4:
                break
        else:
            lam *= 10
            if lam > 1e6:
                break
    return [round(float(v), decimals) for v in np.exp(x)]