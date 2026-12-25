#!/usr/bin/env python3
"""Transkun/演奏 MIDI → PM2S 量化乐谱 MIDI。

这是可选前置步骤：需要本机已有 PM2S 仓库以及它自己的依赖（torch、numpy、
pretty_midi、mido 等）。本模块不复制 PM2S 源码，也不把它列为硬依赖，
只要把 `--pm2s-repo` 指向 PM2S 仓库根目录即可。
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import mido
import numpy as np


def _normalize_notes(raw: list[list[int]]) -> tuple[list[list[int]], int, int]:
    """按 (hand, pitch) 清理零时长、重叠重复与同起音冲突，返回 notes/ dropped/ clipped。"""
    notes: list[list[int]] = []
    dropped = 0
    clipped = 0
    by_key: dict[tuple[int, int], list[list[int]]] = defaultdict(list)
    for n in raw:
        by_key[(n[0], n[1])].append(n)

    for arr in by_key.values():
        arr.sort(key=lambda x: (x[2], x[3]))
        merged: list[list[int]] = []
        for n in arr:
            if merged and merged[-1][2] == n[2]:
                dropped += 1
                if n[4] > merged[-1][4]:
                    merged[-1] = n
            else:
                merged.append(n)
        kept: list[list[int]] = []
        for n in merged:
            if n[3] <= n[2]:
                n[3] = n[2] + 60  # 480 ticks/beat, notes_per_beat=8 -> 1/32 note
                clipped += 1
            if kept and kept[-1][3] > n[2]:
                kept[-1][3] = n[2]
                clipped += 1
            kept.append(n)
        notes.extend(kept)
    return notes, dropped, clipped


def _default_end_time(performance_midi: Path) -> float:
    """给 PM2S 一个覆盖全曲的结束时间（取 MIDI 文件长度 + 半秒余量）。"""
    length = float(mido.MidiFile(str(performance_midi)).length or 0.0)
    return length + 0.5 if length > 0 else 120.0


def _tempo_changes_from_time_tick(
    time_tick_dict: dict[int, int],
    ticks_per_beat: int,
) -> list[dict[str, int]]:
    """按 PM2S 同一口径从 time→tick 映射生成 tempo 事件，但把极端间隔夹在 MIDI 合法范围内。

    PM2S 自己的 `get_mido_messages` 用 `tempo < 8e6` 断言；长音/稀疏段里一次
    0.3s 的时间间隔被量化到很小 tick 差时会算出 <8 BPM 的合法慢速，断言会直接中断
    整首量化。MIDI tempo 的 24 位上限是 0xFFFFFF，夹到合法范围后事件仍能写入。
    """
    time_list = list(time_tick_dict.keys())
    tick_list = list(time_tick_dict.values())
    changes: list[dict[str, int]] = []
    time_prev, tick_prev = 0, 0
    for time_cur, tick_cur in zip(time_list, tick_list):
        if tick_cur == tick_prev:
            continue
        tempo = int(
            round(ticks_per_beat * (time_cur - time_prev) / (tick_cur - tick_prev))
        )
        tempo = max(1, min(tempo, 0xFFFFFF))
        changes.append({"tick": tick_prev, "tempo": tempo})
        time_prev, tick_prev = time_cur, tick_cur
    return changes


def quantize(
    performance_midi: str | Path,
    out_midi: str | Path,
    pm2s_repo: str | Path,
    *,
    start_time: float = 0.0,
    end_time: float | None = None,
    ticks_per_beat: int = 480,
) -> dict:
    performance_midi = Path(performance_midi).expanduser().resolve()
    out_midi = Path(out_midi).expanduser().resolve()
    pm2s_repo = Path(pm2s_repo).expanduser().resolve()
    if not performance_midi.is_file():
        raise FileNotFoundError(f"找不到演奏 MIDI：{performance_midi}")
    if not (pm2s_repo / "pm2s").is_dir():
        raise FileNotFoundError(f"找不到 PM2S 仓库（需要包含 pm2s/）：{pm2s_repo}")

    if str(pm2s_repo) not in sys.path:
        sys.path.insert(0, str(pm2s_repo))

    from pm2s import CRNNJointPM2S  # type: ignore
    from pm2s.io.midi_read import read_note_sequence  # type: ignore
    from pm2s.io.midi_write import write_midi_score  # type: ignore
    from pm2s.io.utilities import sec2microsec  # type: ignore

    if end_time is None:
        end_time = _default_end_time(performance_midi)
    end_time = float(end_time)

    pm = CRNNJointPM2S(
        beat_pps_args={
            "prob_thresh": 0.5,
            "penalty": 1.0,
            "merge_downbeats": False,
            "method": "dp",
        },
        ticks_per_beat=ticks_per_beat,
        notes_per_beat=[1, 6, 8],
    )
    note_seq = read_note_sequence(str(performance_midi), start_time, end_time)
    if len(note_seq) == 0:
        raise RuntimeError("PM2S 没有从输入 MIDI 读到任何音符")
    beats, downbeats, hands, keys, ts = pm.get_score_features(note_seq)
    t2t = pm.prepare_time2tick(
        beats,
        np.concatenate([note_seq[:, 1], note_seq[:, 1] + note_seq[:, 2]]),
        start_time,
        end_time,
    )

    raw: list[list[int]] = []
    for i in range(len(note_seq)):
        pitch = int(note_seq[i, 0])
        vel = int(note_seq[i, 3])
        ch = int(hands[i])
        on = int(t2t[sec2microsec(note_seq[i, 1])])
        off = int(t2t[sec2microsec(note_seq[i, 1] + note_seq[i, 2])])
        raw.append([ch, pitch, on, off, vel])

    notes, dropped, clipped = _normalize_notes(raw)
    if not notes:
        raise RuntimeError("PM2S 量化后没有剩余音符")

    num, den = map(int, str(ts).split("/"))
    msgs = {
        "notes": [
            {
                "onset_tick": n[2],
                "offset_tick": n[3],
                "pitch": n[1],
                "velocity": n[4],
                "channel": n[0],
            }
            for n in notes
        ],
        "key_signature_changes": [{"tick": 0, "key": ks[1]} for ks in keys],
        "time_signature_changes": [
            {"tick": 0, "numerator": num, "denominator": den}
        ],
        "tempo_changes": _tempo_changes_from_time_tick(t2t, ticks_per_beat),
    }
    out_midi.parent.mkdir(parents=True, exist_ok=True)
    write_midi_score(msgs, str(out_midi), ticks_per_beat)

    median_bpm = float(60.0 / np.median(np.diff(beats))) if len(beats) > 1 else None
    summary = {
        "performance_midi": str(performance_midi),
        "score_midi": str(out_midi),
        "start_time_sec": start_time,
        "end_time_sec": end_time,
        "transkun_notes": int(len(note_seq)),
        "pm2s_notes_kept": len(notes),
        "pm2s_notes_clipped": int(clipped),
        "pm2s_notes_dropped": int(dropped),
        "pitch_min": int(min(n[1] for n in notes)),
        "pitch_max": int(max(n[1] for n in notes)),
        "right_hand_notes": sum(1 for n in notes if n[0] == 0),
        "left_hand_notes": sum(1 for n in notes if n[0] == 1),
        "time_signature": str(ts),
        "key_signature": keys[0][1] if keys else None,
        "beats": int(len(beats)),
        "downbeats": int(len(downbeats)),
        "median_bpm": round(median_bpm, 1) if median_bpm else None,
    }
    return summary


def write_summary(summary: dict, path: str | Path) -> None:
    Path(path).write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )