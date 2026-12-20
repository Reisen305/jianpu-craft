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
    因此与 jpFun `@tempoCurve(..., span=end_qn-start_qn)` 的语义一致。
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