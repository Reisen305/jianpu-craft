#!/usr/bin/env python3
"""读取旧 SheetSage2-Refined 的轻量结构标签，作为自动量化先验。

旧路线会输出 meter.lab / key.lab / beat.lab / downbeat.lab。其中拍号与调性段
比较可靠，但 downbeat 数量可能比真实小节多，不适合原样当小节骨架；这里只把
它们用于：
- 确定拍号；
- 确定调性变化顺序与时间；
- 用旧 downbeat 序号在总小节数中的相对位置，推算转调小节；
- 把调性段起点时间写成小节首拍锚点。

总小节数可由旧标签的相对位置配合演奏时长与基准拍长估算，也可由调用方显式给出。
"""
from __future__ import annotations

from pathlib import Path

DEFAULT_BEAT_PRIOR = 0.88
FINAL_CHORD_TAIL = 0.5


def _rows(path: Path) -> list[list[str]]:
    if not path.is_file():
        return []
    rows: list[list[str]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            rows.append(line.split())
    return rows


def _normalize_key(label: str) -> str:
    """把旧标签里的 C:major / F#:minor 归一成 jpFun 使用的调名。"""
    root = label.split(":", 1)[0].strip()
    aliases = {"Db": "C#", "D#": "Eb", "Gb": "F#", "G#": "Ab", "A#": "Bb"}
    if root in aliases:
        return aliases[root]
    if root not in {"C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"}:
        raise ValueError(f"不支持的调性标签：{label}")
    return root


def load_structure_prior(structure_dir: str | Path) -> dict:
    """解析旧转写目录里的拍号、调性段、拍点和下拍。"""
    root = Path(structure_dir).expanduser().resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"找不到结构标签目录：{root}")

    meters: list[dict] = []
    for row in _rows(root / "meter.lab"):
        if len(row) < 3:
            continue
        try:
            meters.append({
                "start": float(row[0]),
                "numerator": int(row[1]),
                "denominator": int(row[2]),
            })
        except ValueError:
            continue
    if not meters:
        raise ValueError(f"{root / 'meter.lab'} 里没有有效拍号")

    counts: dict[tuple[int, int], int] = {}
    for item in meters:
        key = (item["numerator"], item["denominator"])
        counts[key] = counts.get(key, 0) + 1
    meter_counts = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    meter_num, meter_den = meter_counts[0][0]

    keys: list[dict] = []
    for row in _rows(root / "key.lab"):
        if len(row) < 3:
            continue
        try:
            start = float(row[0])
            end = float(row[1])
        except ValueError:
            continue
        if end <= start:
            continue
        normalized = _normalize_key(row[2])
        if keys and keys[-1]["key"] == normalized:
            keys[-1]["end"] = end
        else:
            keys.append({"start": start, "end": end, "key": normalized})
    if not keys:
        raise ValueError(f"{root / 'key.lab'} 里没有有效调性段")

    beats = []
    for row in _rows(root / "beat.lab"):
        if not row:
            continue
        try:
            beats.append(float(row[0]))
        except ValueError:
            continue

    downbeats: list[float] = []
    for row in _rows(root / "downbeat.lab"):
        if not row:
            continue
        try:
            downbeats.append(float(row[0]))
        except ValueError:
            continue
    if not downbeats and beats:
        # 没有 downbeat.lab 时退化为每小节取 beat.lab 的第 1 拍。
        num = meter_num
        downbeats = [beats[i] for i in range(0, len(beats), num)]

    return {
        "source_dir": str(root),
        "meter": f"{meter_num}/{meter_den}",
        "meter_segments": len(meters),
        "meter_has_changes": len(meter_counts) > 1,
        "key_spans": keys,
        "beats": beats,
        "downbeats": downbeats,
    }


def derive_auto_structure(
    prior: dict,
    *,
    start_sec: float,
    last_onset_sec: float,
    last_end_sec: float | None = None,
    total_bars: int | None = None,
    beat_prior: float = DEFAULT_BEAT_PRIOR,
    auto_final_chord: bool | None = None,
) -> dict:
    """从旧结构标签推导当前量化器需要的 meter / bars / key_changes / bar_anchors。"""
    meter = prior["meter"]
    num_s, den_s = meter.split("/", 1)
    beats_per_bar = int(num_s)
    denominator = int(den_s)
    if beats_per_bar <= 0 or denominator <= 0:
        raise ValueError(f"无效拍号：{meter}")
    if beat_prior <= 0:
        raise ValueError("beat_prior 必须大于 0 秒")
    if last_onset_sec < start_sec:
        raise ValueError("最后一个起音早于第一个起音")
    # beat_prior 以四分音符为基准；6/8 等以八分音符为一拍的拍号按拍号分母缩放。
    beat_prior_here = beat_prior * 4.0 / denominator

    if auto_final_chord is None:
        auto_final_chord = (
            last_end_sec is not None
            and last_end_sec - last_onset_sec >= FINAL_CHORD_TAIL
        )
    auto_bars: int | None = None
    if total_bars is None or total_bars <= 0:
        if auto_final_chord:
            main_span = last_onset_sec - start_sec
            main_bars = max(1, int(round(main_span / (beats_per_bar * beat_prior_here))))
            total_bars = main_bars + 1
        else:
            span = (last_end_sec if last_end_sec is not None else last_onset_sec) - start_sec
            total_bars = max(1, int(round(span / (beats_per_bar * beat_prior_here))))
        auto_bars = total_bars
    if total_bars <= 0:
        raise ValueError("总小节数必须大于 0")

    downbeats = prior.get("downbeats") or []
    key_spans = prior.get("key_spans") or []
    key_changes: dict[int, str] = {}
    bar_anchors: dict[int, float] = {}
    key_notes: list[dict] = []

    for i, span in enumerate(key_spans):
        if i == 0:
            bar = 1
        else:
            if not downbeats:
                raise ValueError("缺少 downbeat.lab，无法把转调时间映射到小节")
            old_idx = min(
                range(len(downbeats)),
                key=lambda j: abs(downbeats[j] - float(span["start"])),
            )
            # 旧 downbeat 数量可能偏多，按其在全曲中的相对位置缩放到目标小节数。
            new_idx = int(round(old_idx * total_bars / len(downbeats)))
            bar = max(2, min(total_bars, new_idx + 1))
            prev_bar = max(key_changes, default=0)
            bar = max(bar, prev_bar + 1)
            if bar > total_bars:
                continue
        key_changes[bar] = span["key"]
        if bar > 1:
            bar_anchors[bar] = round(float(span["start"]), 3)
        key_notes.append({
            "bar": bar,
            "key": span["key"],
            "start_sec": round(float(span["start"]), 3),
            "old_downbeat_index": (
                None if i == 0 or not downbeats else
                min(range(len(downbeats)), key=lambda j: abs(downbeats[j] - float(span["start"])))
            ),
        })

    if 1 not in key_changes:
        key_changes[1] = key_spans[0]["key"]

    return {
        "meter": meter,
        "total_bars": total_bars,
        "estimated_bars": auto_bars is not None,
        "final_chord_bar": total_bars if auto_final_chord else None,
        "auto_final_chord": bool(auto_final_chord),
        "key_changes": {str(k): v for k, v in sorted(key_changes.items())},
        "bar_anchors": {str(k): round(v, 3) for k, v in sorted(bar_anchors.items())},
        "key_notes": key_notes,
        "old_downbeats": len(downbeats),
        "old_beats": len(prior.get("beats") or []),
        "beat_prior": beat_prior,
        "source_dir": prior.get("source_dir"),
        "meter_has_changes": prior.get("meter_has_changes", False),
    }