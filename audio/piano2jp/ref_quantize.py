#!/usr/bin/env python3
"""按已知拍号/小节数约束，把演奏 MIDI 重新量化成双手 score MIDI。

适用于 PM2S 自动拍点明显跑偏、但手头有参考谱可确定拍号和小节数的曲子：
用演奏起音做动态规划节拍跟踪，把最后一个长和弦对齐到末小节首拍，
再按拍点把音符吸附到 32 分网格。调号变化写进 score MIDI，供后续 MuseScore 导出。
"""
from __future__ import annotations

import argparse
import collections
import json
import math
from pathlib import Path
import sys

import mido
import numpy as np
import pretty_midi

from sheet_prior import DEFAULT_BEAT_PRIOR, derive_auto_structure, load_structure_prior

GRID = 8  # 每拍 8 格 = 32 分音符
TICKS_PER_BEAT = 480
DT = 0.02
MIN_BEAT = 0.45
MAX_BEAT = 1.35
MEDIAN_BEAT = 0.88
PENALTY_W = 6.0

KEY_NAMES = {
    0: "C", 1: "C#", 2: "D", 3: "Eb", 4: "E", 5: "F",
    6: "F#", 7: "G", 8: "Ab", 9: "A", 10: "Bb", 11: "B",
}
KEY_TO_PC = {v: k for k, v in KEY_NAMES.items()}
KEY_TO_PC.update({"Db": 1, "D#": 3, "Gb": 6, "G#": 8, "A#": 10, "B#": 0, "Fb": 4, "E#": 5, "Cb": 11})
KEY_TO_PC.update({"C": 0, "C#": 1, "D": 2, "Eb": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "Ab": 8, "A": 9, "Bb": 10, "B": 11})


def parse_meter(text: str) -> tuple[int, int]:
    num, den = (int(x) for x in text.replace(" ", "").split("/"))
    if num <= 0 or den <= 0:
        raise ValueError(f"无效拍号：{text}")
    return num, den


def parse_key_changes(text: str | None, total_bars: int) -> dict[int, str]:
    if not text:
        return {}
    out: dict[int, str] = {}
    for part in text.split(","):
        if not part.strip():
            continue
        bar_s, key = part.split(":", 1)
        bar = int(bar_s)
        key = key.strip()
        if key not in KEY_TO_PC:
            raise ValueError(f"不支持的调性：{key}")
        if not 1 <= bar <= total_bars:
            raise ValueError(f"调号变化小节超出范围：第 {bar} 小节（共 {total_bars} 小节）")
        out[bar] = key
    return out


def _cluster_onsets(notes: list[dict], gap: float = 0.06) -> list[tuple[float, float]]:
    clusters: list[tuple[float, float]] = []
    for n in sorted(notes, key=lambda x: x["start"]):
        t = n["start"]
        w = 0.5 + n["vel"] / 127.0
        if clusters and t - clusters[-1][0] <= gap:
            t0, old_w = clusters[-1]
            clusters[-1] = (t0, old_w + w)
        else:
            clusters.append((t, w))
    return clusters


def _onset_curve(clusters: list[tuple[float, float]], t0: float, t1: float, sigma: float = 0.04) -> np.ndarray:
    n = int(round((t1 - t0) / DT)) + 1
    env = np.zeros(n, dtype=np.float64)
    radius = int(round(0.12 / DT))
    for t, w in clusters:
        idx = int(round((t - t0) / DT))
        if idx < -radius or idx > n - 1 + radius:
            continue
        lo = max(0, idx - radius)
        hi = min(n - 1, idx + radius)
        xs = np.arange(lo - idx, hi - idx + 1) * DT
        env[lo:hi + 1] += w * np.exp(-0.5 * (xs / sigma) ** 2)
    env /= max(env.max(), 1e-9)
    return env


def _dp_beats(
    env: np.ndarray,
    n_beats: int,
    *,
    beat_min: float = MIN_BEAT,
    beat_max: float = MAX_BEAT,
    median_beat: float = MEDIAN_BEAT,
) -> list[int]:
    """从 env[0] 到 env[-1] 选 n_beats 个间隔（n_beats+1 个拍点）。"""
    n = len(env)
    end_frame = n - 1
    lags = np.arange(int(round(beat_min / DT)), int(round(beat_max / DT)) + 1)
    pen = PENALTY_W * np.log((lags * DT) / median_beat) ** 2
    neg_inf = -1e18
    dp = np.full(n, neg_inf, dtype=np.float64)
    dp[0] = env[0]
    back = np.zeros((n_beats + 1, n), dtype=np.uint8)
    for k in range(1, n_beats + 1):
        new = np.full(n, neg_inf, dtype=np.float64)
        best_lag = np.zeros(n, dtype=np.uint8)
        lo = max(1, k * lags[0], end_frame - (n_beats - k) * lags[-1])
        hi = min(end_frame, k * lags[-1], end_frame - (n_beats - k) * lags[0])
        if lo > hi:
            raise ValueError(f"拍点约束无解：第 {k} 拍无法在剩余步数内到达终点")
        for li, lag in enumerate(lags):
            src_lo = max(0, lo - lag)
            src_hi = hi - lag
            if src_hi < src_lo:
                continue
            cand = dp[src_lo:src_hi + 1] - pen[li]
            dst = cand > new[src_lo + lag:src_hi + lag + 1]
            new_slice = new[src_lo + lag:src_hi + lag + 1]
            new_slice[dst] = cand[dst]
            best_lag[src_lo + lag:src_hi + lag + 1][dst] = li
        valid = new > neg_inf / 2
        new[valid] += env[valid]
        dp = new
        back[k] = best_lag
    if dp[end_frame] <= neg_inf / 2:
        raise ValueError("拍点约束无解：无法从末起音覆盖到末小节首拍")
    frames = [end_frame]
    cur = end_frame
    for k in range(n_beats, 0, -1):
        li = int(back[k][cur])
        cur -= int(lags[li])
        frames.append(cur)
    frames.reverse()
    return frames


def track_beats(
    notes: list[dict],
    *,
    total_bars: int,
    beats_per_bar: int,
    final_chord_bar: int | None = None,
    bar_anchors: dict[int, float] | None = None,
    beat_scale: float = 1.0,
) -> list[float]:
    """返回 total_bars*beats_per_bar+1 个拍点秒数（首拍=第一个起音）。

    beats_per_bar 按拍号分母计数（6/8 即每小节 6 个八分拍）；beat_scale=4/分母，
    把以四分音符为基准的拍长范围缩放到分母拍（6/8 的八分拍约为四分拍的一半）。
    """
    if total_bars <= 0:
        raise ValueError("total_bars 必须大于 0")
    if not notes:
        raise ValueError("没有音符")
    if beat_scale <= 0:
        raise ValueError("beat_scale 必须大于 0")
    beat_min = MIN_BEAT * beat_scale
    beat_max = MAX_BEAT * beat_scale
    median_beat = MEDIAN_BEAT * beat_scale
    beats_total = total_bars * beats_per_bar
    clusters = _cluster_onsets(notes)
    t0 = clusters[0][0]
    last_onset = max(n["start"] for n in notes)
    last_end = max(n["end"] for n in notes)
    if final_chord_bar is not None and not 1 <= final_chord_bar <= total_bars:
        raise ValueError(f"final_chord_bar={final_chord_bar} 超出 1..{total_bars}")

    if final_chord_bar is None:
        main_beats = beats_total
        end_main = last_end
        tail = None
    else:
        main_beats = (final_chord_bar - 1) * beats_per_bar
        end_main = last_onset
        tail = beats_per_bar
        if main_beats <= 0:
            raise ValueError("final_chord_bar 不能是第 1 小节")
        if end_main <= t0:
            raise ValueError("末小节首拍与第一拍重合，无法跟踪")
    if end_main - t0 < min(beat_min, beat_max) * main_beats / 4:
        raise ValueError("音频太短，无法铺满给定小节数")

    anchors: dict[int, float] = {0: t0, main_beats: end_main}
    for bar_no, t_anchor in (bar_anchors or {}).items():
        if not 1 <= bar_no <= total_bars:
            raise ValueError(f"bar_anchor 小节超出范围：第 {bar_no} 小节（共 {total_bars} 小节）")
        beat_idx = (bar_no - 1) * beats_per_bar
        if beat_idx <= 0 or beat_idx >= main_beats:
            raise ValueError(f"bar_anchor 第 {bar_no} 小节超出主段范围")
        anchors[beat_idx] = float(t_anchor)
    ordered = sorted(anchors.items())
    for (b0, t0a), (b1, t1a) in zip(ordered, ordered[1:]):
        if b1 <= b0 or t1a <= t0a:
            raise ValueError(f"锚点时间必须递增：拍 {b0} ({t0a}) → 拍 {b1} ({t1a})")
        avg = (t1a - t0a) / (b1 - b0)
        if not 0.35 * beat_scale <= avg <= 2.5 * beat_scale:
            raise ValueError(f"锚点区间 {b0}..{b1} 平均拍长 {avg:.3f}s 不合理")

    beats: list[float] = []
    for (b0, ta), (b1, tb) in zip(ordered, ordered[1:]):
        seg_env = _onset_curve(clusters, ta, tb)
        frames = _dp_beats(
            seg_env, b1 - b0,
            beat_min=beat_min, beat_max=beat_max, median_beat=median_beat,
        )
        seg = [ta + f * DT for f in frames]
        seg[-1] = tb
        beats.extend(seg if not beats else seg[1:])

    anchor_idx = set(anchors)
    onset_times = np.array([c[0] for c in clusters])
    for i in range(1, len(beats) - 1):
        if i in anchor_idx:
            continue
        j = int(np.argmin(np.abs(onset_times - beats[i])))
        if abs(onset_times[j] - beats[i]) <= 0.075:
            cand = float(onset_times[j])
            if beats[i - 1] + beat_min * 0.6 < cand < beats[i + 1] - beat_min * 0.6:
                beats[i] = cand

    if tail is not None:
        start = beats[-1]
        span = max(last_end - start, 0.2)
        beats.extend(start + span * j / tail for j in range(1, tail + 1))
    elif len(beats) < beats_total + 1:
        beats = list(np.linspace(t0, last_end, beats_total + 1))
    return beats


def quantize_notes(notes: list[dict], beats: list[float], total_bars: int, beats_per_bar: int, grid: int = GRID) -> list[dict]:
    beats_arr = np.asarray(beats, dtype=float)
    total_units = total_bars * beats_per_bar * grid
    if len(beats_arr) != total_units // grid + 1:
        raise ValueError("拍点数量与小节/拍号不匹配")

    def t2qn(t: float) -> float:
        if t <= beats_arr[0]:
            return 0.0
        idx = int(np.searchsorted(beats_arr, t, side="right") - 1)
        idx = min(idx, len(beats_arr) - 2)
        return idx + (t - beats_arr[idx]) / (beats_arr[idx + 1] - beats_arr[idx])

    merged: dict[tuple[int, int, int], dict] = {}
    for n in notes:
        on = int(round(t2qn(float(n["start"])) * grid))
        off = int(round(t2qn(float(n["start"]) + float(n["dur"])) * grid))
        on = max(0, min(total_units - 1, on))
        off = max(on + 1, min(total_units, off))
        key = (int(n["hand"]), int(n["pitch"]), on)
        item = {"hand": key[0], "pitch": key[1], "on": on, "off": off, "vel": int(n["vel"])}
        if key not in merged or off - on > merged[key]["off"] - merged[key]["on"]:
            merged[key] = item
    return sorted(merged.values(), key=lambda x: (x["on"], x["hand"], x["pitch"]))


def write_score_midi(
    notes: list[dict],
    out_midi: str | Path,
    *,
    meter: tuple[int, int],
    key_changes: dict[int, str],
    bpm: float,
    ticks_per_beat: int = TICKS_PER_BEAT,
    grid: int = GRID,
) -> dict:
    ticks_per_quarter = ticks_per_beat
    # MIDI 的 ticks_per_beat 固定按四分音符计；拍号分母是八分/二分音符时换算成
    # 每“拍号分母拍”的 tick 数（6/8 的八分拍 = 240 tick，每小节 6×240 = 1440）。
    if (ticks_per_quarter * 4) % meter[1] != 0:
        raise ValueError(f"拍号分母 {meter[1]} 无法换算成整数 MIDI tick")
    ticks_per_den = ticks_per_quarter * 4 // meter[1]
    if ticks_per_den % grid != 0:
        raise ValueError(
            f"拍号 {meter[0]}/{meter[1]} 下每拍 {ticks_per_den} tick 不能被 grid={grid} 整除"
        )
    tick_per_unit = ticks_per_den // grid
    bar_ticks = meter[0] * ticks_per_den
    events: list[tuple[int, int, mido.Message]] = []

    def add(tick: int, order: int, msg: mido.Message):
        events.append((int(tick), order, msg))

    add(0, 0, mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm), time=0))
    add(0, 0, mido.MetaMessage("time_signature", numerator=meter[0], denominator=meter[1], time=0))
    for bar in sorted(key_changes):
        tick = (bar - 1) * bar_ticks
        add(tick, 0, mido.MetaMessage("key_signature", key=key_changes[bar], time=0))
    if 1 not in key_changes:
        add(0, 0, mido.MetaMessage("key_signature", key="C", time=0))

    meta_events = sorted(events, key=lambda x: (x[0], x[1]))
    meta_track = mido.MidiTrack()
    meta_track.append(mido.MetaMessage("track_name", name="piano2jp ref score", time=0))
    prev_tick = 0
    for tick, _, msg in meta_events:
        meta_track.append(msg.copy(time=tick - prev_tick))
        prev_tick = tick
    meta_track.append(mido.MetaMessage("end_of_track", time=0))

    mid = mido.MidiFile(type=1, ticks_per_beat=ticks_per_beat)
    mid.tracks.append(meta_track)
    # MuseScore 的 MIDI 导入把同通道的多个轨道合成一个双手谱表；两条轨道分别放左右手。
    for hand in (0, 1):
        hand_events: list[tuple[int, int, mido.Message]] = []
        for n in notes:
            if n["hand"] != hand:
                continue
            on_tick = n["on"] * tick_per_unit
            off_tick = n["off"] * tick_per_unit
            msg_on = mido.Message("note_on", channel=0, note=n["pitch"], velocity=max(1, min(127, n["vel"])), time=0)
            msg_off = mido.Message("note_off", channel=0, note=n["pitch"], velocity=0, time=0)
            hand_events.append((on_tick, 2, msg_on))
            hand_events.append((off_tick, 1, msg_off))
        hand_events.sort(key=lambda x: (x[0], x[1]))
        track = mido.MidiTrack()
        prev_tick = 0
        for tick, _, msg in hand_events:
            track.append(msg.copy(time=tick - prev_tick))
            prev_tick = tick
        track.append(mido.MetaMessage("end_of_track", time=0))
        mid.tracks.append(track)
    out_path = Path(out_midi)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    mid.save(str(out_path))
    return {"score_midi": str(out_path), "ticks_per_beat": ticks_per_beat, "tick_per_unit": tick_per_unit}


def assign_hands_pm2s(performance_midi: str | Path, pm2s_repo: str | Path) -> list[dict]:
    pm2s_repo = Path(pm2s_repo).expanduser().resolve()
    if str(pm2s_repo) not in sys.path:
        sys.path.insert(0, str(pm2s_repo))
    from pm2s import CRNNJointPM2S  # type: ignore
    from pm2s.io.midi_read import read_note_sequence  # type: ignore

    pm_file = Path(performance_midi).expanduser().resolve()
    pm = pretty_midi.PrettyMIDI(str(pm_file))
    length = float(mido.MidiFile(str(pm_file)).length or 0.0)
    end_time = max(length, max((n.end for inst in pm.instruments for n in inst.notes), default=0.0)) + 0.5
    seq = read_note_sequence(str(pm_file), 0.0, end_time)
    hands = CRNNJointPM2S().hand_part_processor.process_note_seq(seq)
    out = []
    for i in range(len(seq)):
        out.append({
            "pitch": int(seq[i, 0]),
            "start": float(seq[i, 1]),
            "dur": float(seq[i, 2]),
            "end": float(seq[i, 1] + seq[i, 2]),
            "vel": int(seq[i, 3]),
            "hand": int(hands[i]),
        })
    return out


def _looks_like_final_chord(notes: list[dict]) -> bool:
    """判断结尾是否是长延续的多音和弦；单音长音不算。"""
    last_onset = max(float(n["start"]) for n in notes)
    last_end = max(float(n["end"]) for n in notes)
    cluster = [n for n in notes if 0 <= last_onset - float(n["start"]) <= 0.35]
    return last_end - last_onset >= 1.5 and len(cluster) >= 2


def _beat_grid_score(
    notes: list[dict],
    beats: list[float],
    *,
    final_chord_bar: int | None,
    beats_per_bar: int,
    beat_prior: float,
) -> float:
    """自动小节数候选评分：拍点落在起音上的支持度、起音强度、间隔规整度与速度先验。"""
    clusters = _cluster_onsets(notes)
    if not clusters or len(beats) < 3:
        return float("-inf")
    onsets = np.asarray([c[0] for c in clusters], dtype=float)
    grid = np.asarray(beats, dtype=float)
    # 末小节若是长尾和弦，它的后几拍本来没有起音，不参与支持度/强度评分。
    if final_chord_bar is not None:
        main_count = (final_chord_bar - 1) * beats_per_bar + 1
        arr = grid[:main_count]
    else:
        arr = grid[:-1]
    if len(arr) < 2:
        return float("-inf")
    dist = np.asarray([np.min(np.abs(onsets - b)) for b in arr])
    support = float((dist < 0.075).mean())
    env = _onset_curve(clusters, float(arr[0]), float(arr[-1]))
    frames = np.rint((arr - arr[0]) / DT).astype(int).clip(0, len(env) - 1)
    strength = float(env[frames].mean())
    intervals = np.diff(arr)
    if np.any(intervals <= 0):
        return float("-inf")
    regularity = float(np.std(np.log(intervals)))
    median_interval = float(np.median(intervals))
    tempo_penalty = 2.5 * float(np.log(median_interval / beat_prior) ** 2)
    return support + 0.5 * strength - regularity - tempo_penalty


def reference_quantize(
    performance_midi: str | Path,
    out_midi: str | Path,
    pm2s_repo: str | Path,
    *,
    meter: str | None = "4/4",
    total_bars: int = 0,
    key_changes: str | None = None,
    final_chord_bar: int | None = None,
    bar_anchors: str | None = None,
    grid: int = GRID,
    bpm: float | None = None,
    structure_dir: str | Path | None = None,
    beat_prior: float = DEFAULT_BEAT_PRIOR,
) -> dict:
    notes = assign_hands_pm2s(performance_midi, pm2s_repo)
    if not notes:
        raise ValueError("演奏 MIDI 中没有音符")

    prior_summary: dict | None = None
    prior_anchors: dict[int, float] = {}
    if structure_dir:
        first_onset = min(float(n["start"]) for n in notes)
        last_onset = max(float(n["start"]) for n in notes)
        last_end = max(float(n["end"]) for n in notes)
        prior = load_structure_prior(structure_dir)
        auto_final_chord = _looks_like_final_chord(notes)
        auto_bars_requested = total_bars <= 0
        prior_summary = derive_auto_structure(
            prior,
            start_sec=first_onset,
            last_onset_sec=last_onset,
            last_end_sec=last_end,
            total_bars=total_bars if not auto_bars_requested else None,
            beat_prior=beat_prior,
            auto_final_chord=auto_final_chord,
        )
        if auto_bars_requested:
            base_bars = int(prior_summary["total_bars"])
            total_bars = base_bars
            # 固定 0.88s 的基准拍长只用于给候选小节数一个起点；再围绕它按真实起音
            # 搜索一遍，避免速度偏快/偏慢时整曲小节数整体估偏（如《熟睡的猫》45→49）。
            if key_changes is None and not bar_anchors:
                num_c, den_c = parse_meter(str(prior_summary["meter"]))
                scale_c = 4.0 / den_c
                base_anchor = {
                    int(k): float(v) for k, v in prior_summary["bar_anchors"].items()
                }
                max_anchor_bar = max(base_anchor, default=1)
                candidates: list[tuple[float, int]] = []
                for n_bars in range(max(1, base_bars - 8), base_bars + 9):
                    if n_bars < max_anchor_bar:
                        continue
                    try:
                        cand_beats = track_beats(
                            notes,
                            total_bars=n_bars,
                            beats_per_bar=num_c,
                            final_chord_bar=n_bars if auto_final_chord else None,
                            bar_anchors=base_anchor,
                            beat_scale=scale_c,
                        )
                        score = _beat_grid_score(
                            notes,
                            cand_beats,
                            final_chord_bar=n_bars if auto_final_chord else None,
                            beats_per_bar=num_c,
                            beat_prior=beat_prior * scale_c,
                        )
                        candidates.append((score, n_bars))
                    except Exception:
                        continue
                if candidates:
                    best_score = max(c[0] for c in candidates)
                    # 分数接近时优先原来的估算，避免在几乎等价的小节数间来回跳。
                    close = [c for c in candidates if c[0] >= best_score - 0.005]
                    _, total_bars = min(
                        close, key=lambda c: (abs(c[1] - base_bars), -c[0])
                    )
                    prior_summary["total_bars"] = total_bars
                    if auto_final_chord:
                        prior_summary["final_chord_bar"] = total_bars
        if meter is None:
            meter = str(prior_summary["meter"])
        if key_changes is None:
            key_changes = ",".join(
                f"{bar}:{key}" for bar, key in prior_summary["key_changes"].items()
            )
            prior_anchors = {
                int(k): float(v) for k, v in prior_summary["bar_anchors"].items()
            }
        if final_chord_bar is None:
            final_chord_bar = prior_summary.get("final_chord_bar")

    if meter is None:
        meter = "4/4"
    if total_bars <= 0:
        raise ValueError("必须给出 total_bars，或提供 --structure-dir 自动估算")
    num, den = parse_meter(meter)
    # 拍号分母为一拍（4/4 的四分音符、6/8 的八分音符）；量化网格保持物理上每四分音符
    # grid 格（默认 8 格 = 32 分），所以分母不是 4 时每拍的格数按 4/den 缩放。
    if (grid * 4) % den != 0:
        raise ValueError(f"拍号 {num}/{den} 下 grid={grid}（每四分音符格数）无法整除")
    grid_eff = grid * 4 // den
    beat_scale = 4.0 / den
    beats_per_bar = num
    key_map = parse_key_changes(key_changes, total_bars)
    anchor_map: dict[int, float] = dict(prior_anchors)
    if bar_anchors:
        for part in bar_anchors.split(","):
            if not part.strip():
                continue
            bar_s, time_s = part.split(":", 1)
            anchor_map[int(bar_s)] = float(time_s)
    beats = track_beats(
        notes,
        total_bars=total_bars,
        beats_per_bar=beats_per_bar,
        final_chord_bar=final_chord_bar,
        bar_anchors=anchor_map,
        beat_scale=beat_scale,
    )
    # 结尾和弦常带琶音滚动（各音相差几十毫秒），统一吸附到末小节首拍，避免被拆到上一小节。
    if final_chord_bar is not None and notes:
        last_onset = max(n["start"] for n in notes)
        final_beat_time = beats[(final_chord_bar - 1) * beats_per_bar]
        cluster = [n for n in notes if 0 <= last_onset - n["start"] <= 0.35]
        if cluster:
            cluster_end = max(n["start"] + n["dur"] for n in cluster)
            for n in cluster:
                n["start"] = final_beat_time
                n["dur"] = max(0.05, cluster_end - final_beat_time)
                n["end"] = cluster_end
    qnotes = quantize_notes(notes, beats, total_bars, beats_per_bar, grid=grid_eff)
    intervals = np.diff(np.asarray(beats))
    # 拍点间隔是“拍号分母拍”的时长；速度统一换算成四分音符 BPM（MIDI/谱面口径）。
    median_quarter = float(np.median(intervals) * den / 4.0)
    median_bpm = float(60.0 / median_quarter)
    if bpm is None:
        bpm = round(median_bpm, 1)
    info = write_score_midi(qnotes, out_midi, meter=(num, den), key_changes=key_map, bpm=bpm, grid=grid_eff)
    start_sec = float(beats[0])
    end_sec = float(beats[-1])
    return {
        **info,
        "performance_midi": str(Path(performance_midi).expanduser().resolve()),
        "total_bars": total_bars,
        "meter": f"{num}/{den}",
        "grid_per_beat": grid_eff,
        "grid_per_quarter": grid,
        "final_chord_bar": final_chord_bar,
        "bar_anchors": {str(k): round(v, 3) for k, v in sorted(anchor_map.items())},
        "key_changes": {str(k): v for k, v in sorted(key_map.items())},
        "tempo_bpm": bpm,
        "median_bpm": round(median_bpm, 1),
        "start_sec": round(start_sec, 3),
        "end_sec": round(end_sec, 3),
        "notes_in": len(notes),
        "notes_out": len(qnotes),
        "right_hand_notes": sum(1 for n in qnotes if n["hand"] == 0),
        "left_hand_notes": sum(1 for n in qnotes if n["hand"] == 1),
        "beat_interval_min": round(float(intervals.min()), 3),
        "beat_interval_median": round(float(np.median(intervals)), 3),
        "beat_interval_max": round(float(intervals.max()), 3),
        "structure_prior": prior_summary,
        "beats": [round(float(x), 4) for x in beats],
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="按参考谱拍号/小节数约束重新量化演奏 MIDI")
    p.add_argument("--performance-midi", required=True)
    p.add_argument("--out-midi", required=True)
    p.add_argument("--summary", default=None)
    p.add_argument("--pm2s-repo", required=True, help="PM2S 仓库根目录（只用左右手模型）")
    p.add_argument("--meter", default=None, help="参考谱拍号，如 4/4；提供 --structure-dir 且未指定时读 meter.lab")
    p.add_argument("--bars", type=int, default=0, help="总小节数；提供 --structure-dir 且为 0 时按演奏时长与基准拍长估算")
    p.add_argument("--key-changes", default=None, help='调号变化，如 "1:C,37:E"（1 起始小节号）；未指定时读取 key.lab')
    p.add_argument("--final-chord-bar", type=int, default=None, help="最后一个起音所在小节（末小节长和弦对齐该小节首拍）")
    p.add_argument("--bar-anchors", default=None, help='额外小节首拍时间锚点，如 "37:131.166"（处理终止/延长音后的小节错位）')
    p.add_argument(
        "--structure-dir",
        default=None,
        help="旧 SheetSage2-Refined 输出目录（含 meter.lab/key.lab/beat.lab/downbeat.lab），自动提供拍号、调性段、转调小节与锚点",
    )
    p.add_argument(
        "--beat-prior",
        type=float,
        default=DEFAULT_BEAT_PRIOR,
        help=f"自动估算小节数时的基准拍长（秒），默认 {DEFAULT_BEAT_PRIOR}",
    )
    p.add_argument("--bpm", type=float, default=None, help="写入 score MIDI 的基准 BPM；默认取拍点中位数速度")
    p.add_argument("--grid", type=int, default=GRID, help="每拍网格数，默认 8（32 分）")
    args = p.parse_args(argv)
    summary = reference_quantize(
        args.performance_midi,
        args.out_midi,
        args.pm2s_repo,
        meter=args.meter,
        total_bars=args.bars,
        key_changes=args.key_changes,
        final_chord_bar=args.final_chord_bar,
        bar_anchors=args.bar_anchors,
        grid=args.grid,
        bpm=args.bpm,
        structure_dir=args.structure_dir,
        beat_prior=args.beat_prior,
    )
    beats = summary.pop("beats")
    if args.summary:
        Path(args.summary).write_text(json.dumps({**summary, "beats": beats}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())