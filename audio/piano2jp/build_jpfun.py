#!/usr/bin/env python3
"""双手钢琴 MusicXML → jpFun 两行右手/左手简谱（起音简化版）。

输入是 PM2S 量化后的 score.mid 经 MuseScore 导出的 MusicXML；输出是可直接粘贴进
简谱工坊的 `.jp` 脚本。排版默认标准 A4（794×1123），每行 6 小节，避免 32 分
密集音符在 A4 宽度下挤在一起。

速度曲线由 `tempo_curve.py` 从 `score.mid` 提取后传入 `build_jpfun(...)`。
"""
from __future__ import annotations

import collections
from pathlib import Path
from typing import Any

from tempo_curve import read_midi_meta

# 1 unit = 1/8 四分音符（32 分网格）
GRID = 8

# 相对主音的半音 → (简谱数字, 变音记号)；与 1=Ab 的原版规律一致，可平移到其他大调主音。
SPELL = {
    0: ("1", ""),
    2: ("2", ""),
    4: ("3", ""),
    5: ("4", ""),
    7: ("5", ""),
    9: ("6", ""),
    11: ("7", ""),
    1: ("1", "#"),
    3: ("3", "b"),
    6: ("4", "#"),
    8: ("5", "#"),
    10: ("6", "#"),
}

KEY_PC = {
    "C": 0,
    "B#": 0,
    "C#": 1,
    "Db": 1,
    "D": 2,
    "D#": 3,
    "Eb": 3,
    "E": 4,
    "Fb": 4,
    "F": 5,
    "E#": 5,
    "F#": 6,
    "Gb": 6,
    "G": 7,
    "G#": 8,
    "Ab": 8,
    "A": 9,
    "A#": 10,
    "Bb": 10,
    "B": 11,
    "Cb": 11,
}

SUFFIX = {
    1: "///",
    2: "//",
    3: "//.",
    4: "/",
    6: "/.",
    7: "/..",
    8: "",
    12: ".",
    14: "..",
}


def key_to_pc(key: str) -> int:
    name = key.strip()
    if name not in KEY_PC:
        raise ValueError(f"不支持的调性名称：{key}（示例：C、G、Ab、F#）")
    return KEY_PC[name]


def jp_note(pitch: int, tonic_pc: int) -> str:
    """把 MIDI 音高转成固定调简谱记号；tonic_pc=8 即 1=Ab（Ab4=68）。"""
    rel = int(pitch) - (60 + tonic_pc)
    octave = rel // 12
    sem = rel % 12
    digit, acc = SPELL[sem]
    tok = acc + digit
    if octave > 0:
        tok += "'" * octave
    elif octave < 0:
        tok += "," * (-octave)
    return tok


def chord_token(pitches: list[int], tonic_pc: int) -> str:
    toks = [jp_note(x, tonic_pc) for x in sorted(pitches)]
    if len(toks) == 1:
        return toks[0]
    return "@up(" + ",".join("{" + t + "}" for t in toks) + ")"


def split_units(k: int) -> list[tuple[int, str, bool]]:
    if k in SUFFIX:
        return [(k, SUFFIX[k], False)]
    if k == 16:
        return [(8, "", False), (8, "-", True)]
    if k in (9, 10, 11, 15):
        base = k - 8
        return [(base, SUFFIX[base], False), (8, "-", True)]
    if k == 5:
        return [(4, "/", False), (1, "///", False)]
    if k == 13:
        return [(12, ".", False), (1, "///", False)]
    return [(1, "///", False)] * k


def emit_rest(k: int) -> list[str]:
    out: list[str] = []
    rem = k
    for u in (8, 4, 3, 2, 1):
        while rem >= u:
            out.append("0" + SUFFIX.get(u, ""))
            rem -= u
    return out


def emit_event(pitches: list[int], k: int, tonic_pc: int) -> list[str]:
    if not pitches:
        return emit_rest(k)
    tok = chord_token(pitches, tonic_pc)
    out: list[str] = []
    for _, suf, is_dash in split_units(k):
        out.append("-" if is_dash else tok + suf)
    return out


def load_score_data(musicxml: str | Path) -> dict[str, Any]:
    """用 partitura 读取 MusicXML，自动去掉首尾空小节，返回小节/音符数据。"""
    try:
        import partitura as pt
    except ImportError as exc:  # pragma: no cover - 环境相关
        raise RuntimeError(
            "生成简谱需要 partitura：pip install -r audio/piano2jp/requirements.txt"
        ) from exc

    score = pt.load_score(str(musicxml), force_note_ids=True)
    if not score.parts:
        raise ValueError(f"MusicXML 中没有声部：{musicxml}")
    part = score[0]
    na = part.note_array(include_staff=True)
    if len(na) == 0:
        raise ValueError(f"MusicXML 中没有音符：{musicxml}")
    q = float(part._quarter_durations[0])

    notes: list[dict[str, Any]] = []
    for n in na:
        on = float(n["onset_beat"])
        dur = float(n["duration_beat"])
        notes.append(
            {
                "on": on,
                "dur": dur,
                "end": on + dur,
                "pitch": int(n["pitch"]),
                "voice": int(n["voice"]),
                "staff": int(n["staff"]),
            }
        )

    bounds = [
        (float(m.start.t) / q, float(m.end.t) / q) for m in part.measures
    ]
    if not bounds:
        raise ValueError("MusicXML 中没有小节")

    def has_attack(ms: float, me: float) -> bool:
        return any(ms - 1e-6 <= n["on"] < me - 1e-6 for n in notes)

    while bounds and not has_attack(*bounds[0]):
        bounds.pop(0)
    while bounds and not has_attack(*bounds[-1]):
        bounds.pop()
    if not bounds:
        raise ValueError("MusicXML 中没有带起音的小节")

    bar_qn = round(bounds[0][1] - bounds[0][0], 6)
    for ms, me in bounds:
        if abs((me - ms) - bar_qn) > 1e-4:
            raise ValueError(
                "目前只支持小节等长的谱面（遇到长度不同的小节，可能是弱起小节）"
            )

    staffs = sorted({n["staff"] for n in notes})
    if len(staffs) < 2:
        raise ValueError("双手谱需要 MusicXML 包含两个谱表（staff=1/2）")

    return {
        "notes": notes,
        "measure_bounds": bounds,
        "bar_qn": bar_qn,
        "first_bar_start_qn": bounds[0][0],
        "staffs": staffs[:2],
    }


def build_bars(
    score_data: dict[str, Any],
    tonic_pc: int,
    *,
    grid: int = GRID,
) -> tuple[list[list[str]], dict[str, int]]:
    """把音符按小节切成左右手 token；同一格只保留本次起音，时值截至下一次起音或最早结束。"""
    notes = score_data["notes"]
    measure_bounds = score_data["measure_bounds"]
    bar_units = int(round(score_data["bar_qn"] * grid))
    if bar_units <= 0 or abs(score_data["bar_qn"] * grid - bar_units) > 1e-4:
        raise ValueError(f"小节长度 {score_data['bar_qn']} QN 无法对齐到 1/{grid} 拍网格")
    if bar_units > 16:
        # 当前时值编码覆盖 2/4 的 16 格；4/4 的 32 格等更长小节后续再扩展。
        # 4/4 常见音符也可能 <=16 格，但整小节休止会超过；先明确拒绝避免悄悄出错。
        raise ValueError(
            f"当前起音简化版按 2/4 设计（每小节 {bar_units} 格 > 16）；暂不支持更长小节"
        )

    staffs = score_data["staffs"]
    bars: list[list[str]] = []
    stats = collections.Counter()

    for ms, me in measure_bounds:
        active = [
            n for n in notes if n["on"] < me - 1e-6 and n["end"] > ms + 1e-6
        ]
        bar_hands: list[str] = []
        for staff_id in staffs:
            attacks: dict[int, list[int]] = collections.defaultdict(list)
            for n in active:
                if n["staff"] != staff_id:
                    continue
                if n["on"] < ms - 1e-6 or n["on"] >= me - 1e-6:
                    continue  # 跨小节延留不在本小节重新起音
                au = int(round((n["on"] - ms) * grid))
                au = max(0, min(bar_units - 1, au))
                attacks[au].append(n["pitch"])

            tokens: list[str] = []
            attack_units = sorted(attacks)
            cursor = 0
            for ai, u in enumerate(attack_units):
                if u > cursor:
                    tokens.extend(emit_rest(u - cursor))
                    cursor = u
                next_u = attack_units[ai + 1] if ai + 1 < len(attack_units) else bar_units
                group = attacks[u]
                pitches = sorted(set(group))
                min_end_units = bar_units
                for n in active:
                    if n["staff"] != staff_id:
                        continue
                    if int(round((n["on"] - ms) * grid)) != u:
                        continue
                    en = min(n["end"], me)
                    ue = int(round((en - ms) * grid))
                    if ue <= u:
                        ue = u + 1
                    min_end_units = min(min_end_units, ue)
                dur = max(1, min(next_u, min_end_units) - u)
                tokens.extend(emit_event(pitches, dur, tonic_pc))
                cursor = u + dur
                if len(pitches) > 1:
                    stats["chord_events"] += 1
                    stats["chord_notes"] += len(pitches)
                else:
                    stats["single_events"] += 1
            if cursor < bar_units:
                tokens.extend(emit_rest(bar_units - cursor))
            bar_hands.append(" ".join(tokens))
            stats["active_note_count"] += len(
                [
                    n
                    for n in active
                    if n["staff"] == staff_id
                    and n["on"] >= ms - 1e-6
                    and n["on"] < me - 1e-6
                ]
            )
        bars.append(bar_hands)
    return bars, dict(stats)


def build_jpfun(
    musicxml: str | Path,
    out_jp: str | Path,
    *,
    title: str = "",
    subtitle: str = "",
    tempo: float = 75.0,
    key: str | None = None,
    meter: tuple[int, int] | None = None,
    score_midi: str | Path | None = None,
    curve: dict[str, Any] | None = None,
    bars_per_line: int = 6,
    page_width: int = 794,
    page_height: int = 1123,
    hand_names: tuple[str, str] = ("右手", "左手"),
) -> dict[str, Any]:
    """从 MusicXML 生成 `.jp`。

    curve 形如：
        {"start_bar": 63, "span_qn": 14, "bpms": [75.0, 58.6, ...], "text": "rit."}
    其中 start_bar 是去掉首尾空小节后的 1 起始小节号。
    """
    if bars_per_line <= 0:
        raise ValueError("bars_per_line 必须大于 0")

    score_data = load_score_data(musicxml)
    meta = read_midi_meta(score_midi) if score_midi else {}
    key_name = key or meta.get("key")
    meter_val = meter or meta.get("time_signature")
    if not key_name:
        raise ValueError("无法从 score.mid 读到调号，请用 --key 指定（如 Ab）")
    if not meter_val:
        raise ValueError("无法从 score.mid 读到拍号，请用 --meter 指定（如 2/4）")
    if isinstance(meter_val, str):
        num, den = (int(x) for x in meter_val.replace(" ", "").split("/"))
    else:
        num, den = int(meter_val[0]), int(meter_val[1])

    tonic_pc = key_to_pc(str(key_name))
    bars, stats = build_bars(score_data, tonic_pc)

    if curve:
        bpms = list(curve.get("bpms") or [])
        if len(bpms) < 2:
            raise ValueError("tempo curve 至少需要 2 个 BPM 锚点")
        start_bar = int(curve.get("start_bar", 0))
        if start_bar < 1 or start_bar > len(bars):
            raise ValueError(f"curve start_bar={start_bar} 超出 1..{len(bars)}")
        span_qn = curve.get("span_qn")
        if span_qn is None:
            raise ValueError("tempo curve 需要 span_qn")
        curve_text = str(curve.get("text", "rit."))
    else:
        bpms = []
        start_bar = -1
        span_qn = 0.0
        curve_text = ""

    lines = [
        f'@page({page_width}, {page_height}, left=32px, right=32px, barNumbering="1")',
        f"H.title: {title or '未命名钢琴谱'}",
    ]
    if subtitle:
        lines.append(f"H.subtitle: {subtitle}")
    lines.append(f"H.signature: 1={key_name} {num}/{den}")
    lines.append(f"H.tempo: {tempo:g}")
    lines.extend(["", "V{}:"])

    for hand_idx, name in enumerate(hand_names):
        lines.append(f"N({name}): {{")
        body: list[str] = []
        for bi, bar in enumerate(bars):
            bar_no = bi + 1
            if hand_idx == 0 and curve and bar_no == start_bar:
                curve_arg = ", ".join(str(v) for v in bpms)
                span_fmt = f"{span_qn:g}"
                body.append(
                    f'@tempoCurve({curve_arg}, span={span_fmt}, text="{curve_text}")'
                )
            body.append(bar[hand_idx] + " |")
            if bar_no % bars_per_line == 0 and bar_no < len(bars):
                body.append("@br()")
        lines.append(" ".join(body))
        lines.append("}")

    out_path = Path(out_jp)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = "\n".join(lines) + "\n"
    out_path.write_text(text, encoding="utf-8", newline="\n")
    return {
        "out": str(out_path),
        "bars": len(bars),
        "chars": len(text.encode("utf-8")),
        "key": str(key_name),
        "meter": f"{num}/{den}",
        "stats": stats,
        "curve_anchors": len(bpms),
    }