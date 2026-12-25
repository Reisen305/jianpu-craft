#!/usr/bin/env python3
"""双手钢琴 MusicXML → jpFun 两行右手/左手简谱（起音简化版）。

输入是 PM2S 量化后的 score.mid 经 MuseScore 导出的 MusicXML；输出是可直接粘贴进
简谱工坊的 `.jp` 脚本。排版默认标准 A4（794×1123），按小节音符密度自适应分行，
避免 32 分密集音符在 A4 宽度下挤在一起。

速度曲线由 `tempo_curve.py` 从 `score.mid` 提取后传入 `build_jpfun(...)`。
"""
from __future__ import annotations

import collections
import math
import re
from pathlib import Path
from typing import Any

from tempo_curve import read_midi_meta

# 1 unit = 1/8 四分音符（32 分网格）
GRID = 8

# 密度自适应分行：一行音符骨架字符数预算。钢琴双手谱每小节要同时排左右手，
# 比单旋律的 sheet2jp（LINE_BUDGET=115）略紧一档，让 32 分密集段更松一点。
LINE_BUDGET = 100
AUTO_MAX_BARS_PER_LINE = 6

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
        # 5 格 = 八分音符 4 格 + 32 分 1 格；多出来的 1 格不能用增时线表示，
        # 返回 4 格音符，由 emit_event 补一个 32 分休止。不能写成「音符 + 同音 32 分」，
        # 那会被解析成重新起音，听起来多出一个音。
        return [(4, "/", False)]
    if k == 13:
        return [(12, ".", False)]
    if k > 16:
        # 长音（3/4 的 24 格、4/4 的 32 格等）：拆成一个基本音符 + 若干根增时线（每根 1 拍 = 8 格）。
        dashes = (k - 1) // 8
        base = k - 8 * dashes
        if base == 8:
            head = [(8, "", False)]
        elif base == 5:
            # 4+1 已由 emit_event 用休止补足 1 格，避免同音重新起音。
            head = [(4, "/", False)]
        else:
            head = [(base, SUFFIX[base], False)]
        return head + [(8, "-", True)] * dashes
    return [(1, "///", False)] * k


def emit_rest(k: int) -> list[str]:
    out: list[str] = []
    rem = k
    for u in (8, 4, 3, 2, 1):
        while rem >= u:
            out.append("0" + SUFFIX.get(u, ""))
            rem -= u
    return out


def token_units(tok: str) -> int:
    """返回 build_bars 生成的单个 token 占用的 1/8 QN 格数。"""
    base = re.sub(r"@t\d+$", "", tok)
    if base == "-":
        return 8
    if base.startswith("0"):
        suffix = base[1:]
    elif base.startswith("@up("):
        suffix = base[base.rfind(")") + 1:]
    else:
        suffix = ""
        for value in sorted(set(SUFFIX.values()), key=len, reverse=True):
            if value and base.endswith(value):
                suffix = value
                break
    for units, value in SUFFIX.items():
        if value == suffix:
            return units
    raise ValueError(f"无法识别 token 时值：{tok!r}")


def k_units_remainder(k: int) -> int:
    """时值拆成音符+增时线后，必须用末尾休止补足的格数（目前只有 5/13 类为 1）。"""
    return k - sum(u for u, _, _ in split_units(k))


def emit_event(
    pitches: list[int],
    k: int,
    tonic_pc: int,
    mark: str | None = None,
    label: str | None = None,
) -> list[str]:
    if not pitches:
        return emit_rest(k)
    toks = [jp_note(x, tonic_pc) for x in sorted(pitches)]
    if len(toks) == 1 and not mark:
        tok = toks[0]
    elif len(toks) == 1:
        tok = f"@up({{{toks[0]}}}, {mark})"
    else:
        entries = ",".join("{" + t + "}" for t in toks)
        if mark:
            entries += ", " + mark
        tok = "@up(" + entries + ")"
    out: list[str] = []
    parts = split_units(k)
    first = True
    for _, suf, is_dash in parts:
        if is_dash:
            out.append("-")
        elif first:
            # 标签挂在音符本体上（短音符后缀在标签前，如 `1/@t0`）；增时线不重复挂。
            out.append(tok + suf + (f"@{label}" if label else ""))
            first = False
        else:
            out.append(tok + suf)
    rem = k - sum(u for u, _, _ in parts)
    if rem > 0:
        # 无法用增时线精确表示的尾差（如 5/13 格的最后 1 格）用休止补时，
        # 保持下一秒/下一拍的绝对位置不变，也不制造同音重击。
        out.extend(emit_rest(rem))
    return out


def _strip_up_annotations(text: str) -> str:
    """去掉 `@up(…)` 和弦注解（上下叠写，不占横向宽度），保留主音骨架。"""
    out: list[str] = []
    i = 0
    while i < len(text):
        if text.startswith("@up(", i):
            depth = 0
            j = i + 3
            while j < len(text):
                if text[j] == "(":
                    depth += 1
                elif text[j] == ")":
                    depth -= 1
                    if depth == 0:
                        j += 1
                        break
                j += 1
            i = j
            continue
        out.append(text[i])
        i += 1
    return "".join(out)


def bar_weight(bar: str) -> int:
    """小节横向密度：去掉空白与 `@up` 叠音后的音符骨架字符数。"""
    return len(re.sub(r"\s+", "", _strip_up_annotations(bar)))


def plan_line_breaks(
    bars: list[list[str]],
    bars_per_line: int | None = None,
    *,
    line_budget: int = LINE_BUDGET,
    max_bars_per_line: int = AUTO_MAX_BARS_PER_LINE,
) -> set[int]:
    """返回需要在其后插入 `@br()` 的小节 0 起始下标集合。

    显式 `bars_per_line` 时按固定小节数断行；`None` 时按左右手较密的一侧估行宽：
    累计超过 `line_budget` 或达到 `max_bars_per_line` 才断，且至少装 2 小节（尾行除外），
    与 sheet2jp 的密度自适应规则一致。左右手共用同一组断行点。
    """
    total = len(bars)
    if bars_per_line is not None:
        if bars_per_line <= 0:
            raise ValueError("bars_per_line 必须大于 0")
        return {i for i in range(bars_per_line - 1, total - 1, bars_per_line)}

    breaks: set[int] = set()
    weight = 0
    count = 0
    for i, bar_pair in enumerate(bars):
        bar_w = max((bar_weight(bar) for bar in bar_pair), default=0)
        if count >= 2 and (weight + bar_w > line_budget or count >= max_bars_per_line):
            breaks.add(i - 1)
            weight = 0
            count = 0
        weight += bar_w
        count += 1
    return breaks


def load_score_data_from_midi(midi_path: str | Path) -> dict[str, Any]:
    """直接从量化后的双轨 score.mid 读取音符与小节。

    6/8 等非四分拍号下，MuseScore 4 的 MIDI 导入会把音符位置按拍号分母缩放错，
    导致后半段音符被截掉；双手谱直接以 quantize 产物 score.mid 为准即可。
    约定：含音符的 MIDI 轨道按出现顺序分别对应 staff=1/2。
    """
    import mido

    path = Path(midi_path).expanduser().resolve()
    if not path.is_file():
        raise FileNotFoundError(f"找不到 MIDI：{path}")
    mid = mido.MidiFile(str(path))
    tpb = mid.ticks_per_beat
    meter = None
    for msg in mid.tracks[0]:
        if msg.type == "time_signature":
            meter = (int(msg.numerator), int(msg.denominator))
            break
    if not meter:
        raise ValueError(f"MIDI 中缺少拍号：{path}")
    num, den = meter
    bar_qn = num * 4.0 / den
    bar_ticks = tpb * bar_qn
    if abs(bar_ticks - round(bar_ticks)) > 1e-6:
        raise ValueError(f"小节长度无法对齐 MIDI tick：{num}/{den}")
    bar_ticks = int(round(bar_ticks))

    note_tracks: list[tuple[int, list[dict[str, Any]]]] = []
    max_end_tick = 0
    for track_idx, track in enumerate(mid.tracks):
        pending: dict[tuple[int, int], list[int]] = collections.defaultdict(list)
        track_notes: list[dict[str, Any]] = []
        tick = 0
        for msg in track:
            tick += msg.time
            if msg.type == "note_on" and msg.velocity > 0:
                pending[(msg.channel, msg.note)].append(tick)
            elif msg.type == "note_off" or (msg.type == "note_on" and msg.velocity == 0):
                queue = pending.get((msg.channel, msg.note))
                if queue:
                    start = queue.pop(0)
                    if tick > start:
                        track_notes.append({"start_tick": start, "end_tick": tick, "pitch": int(msg.note)})
                        max_end_tick = max(max_end_tick, tick)
            max_end_tick = max(max_end_tick, tick)
        if track_notes:
            track_notes.sort(key=lambda n: (n["start_tick"], n["pitch"]))
            note_tracks.append((track_idx, track_notes))
    if not note_tracks:
        raise ValueError(f"MIDI 中没有音符：{path}")
    if len(note_tracks) < 2:
        raise ValueError("双手谱需要两个含音符的 MIDI 轨道（右手 / 左手）")

    total_bars = max(1, int(math.ceil(max_end_tick / bar_ticks - 1e-9)))
    bounds = [(i * bar_qn, (i + 1) * bar_qn) for i in range(total_bars)]
    notes: list[dict[str, Any]] = []
    for staff_idx, (track_idx, track_notes) in enumerate(note_tracks[:2], start=1):
        for item in track_notes:
            on = item["start_tick"] / tpb
            end = item["end_tick"] / tpb
            notes.append(
                {
                    "on": float(on),
                    "dur": float(end - on),
                    "end": float(end),
                    "pitch": item["pitch"],
                    "voice": track_idx,
                    "staff": staff_idx,
                }
            )
    notes.sort(key=lambda n: (n["on"], n["staff"], n["pitch"]))

    def has_attack(ms: float, me: float) -> bool:
        return any(ms - 1e-6 <= n["on"] < me - 1e-6 for n in notes)

    while bounds and not has_attack(*bounds[0]):
        bounds.pop(0)
    while bounds and not has_attack(*bounds[-1]):
        bounds.pop()
    if not bounds:
        raise ValueError("MIDI 中没有带起音的小节")

    return {
        "notes": notes,
        "measure_bounds": bounds,
        "bar_qn": bar_qn,
        "first_bar_start_qn": bounds[0][0],
        "staffs": [1, 2],
    }


def load_score_data(musicxml: str | Path) -> dict[str, Any]:
    if Path(musicxml).suffix.lower() in {".mid", ".midi"}:
        return load_score_data_from_midi(musicxml)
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
    tonic_by_bar: dict[int, int] | None = None,
    bar_marks: dict[int, str] | None = None,
    with_ties: bool = False,
    with_token_spans: bool = False,
) -> tuple[list[list[str]], dict[str, int]] | tuple[list[list[str]], dict[str, int], dict[int, list[tuple[str, str]]]] | tuple[list[list[str]], dict[str, int], dict[int, list[tuple[str, str]]], list[list[list[tuple[int, str]]]]]:
    """把音符按小节切成左右手 token；同一格只保留本次起音，时值截至下一次起音或最早结束。

    跨小节的长音（上一小节一直延到小节线、且下一小节开头没有新起音撞上）会在小节线处
    接成 `@tie` 链，避免被小节线硬切成休止；多声部重叠仍按单声部起音简化处理。
    """
    notes = score_data["notes"]
    measure_bounds = score_data["measure_bounds"]
    bar_units = int(round(score_data["bar_qn"] * grid))
    if bar_units <= 0 or abs(score_data["bar_qn"] * grid - bar_units) > 1e-4:
        raise ValueError(f"小节长度 {score_data['bar_qn']} QN 无法对齐到 1/{grid} 拍网格")
    if bar_units > 32:
        # 3/4=24 格、4/4=32 格已支持；更长的复拍子小节暂不展开。
        raise ValueError(
            f"当前起音简化版支持最长 4/4（每小节 {bar_units} 格 > 32）；暂不支持更长小节"
        )

    staffs = score_data["staffs"]
    note_ids = {id(n): i for i, n in enumerate(notes)}
    bars: list[list[str]] = []
    token_spans: list[list[list[tuple[int, str]]]] = []
    stats = collections.Counter()
    ties_by_staff: dict[int, list[tuple[str, str]]] = {staff_id: [] for staff_id in staffs}
    tie_seq = 0
    # 上一小节末尾挂好了标签、仍有可能延到本小节开头的音符：staff -> {note_id: label}
    pending_continue: dict[int, dict[int, str]] = {staff_id: {} for staff_id in staffs}

    for bi, (ms, me) in enumerate(measure_bounds):
        bar_tonic = (tonic_by_bar or {}).get(bi + 1, tonic_pc)
        pending_mark = (bar_marks or {}).get(bi + 1)
        active = [
            n for n in notes if n["on"] < me - 1e-6 and n["end"] > ms + 1e-6
        ]
        next_continue: dict[int, dict[int, str]] = {staff_id: {} for staff_id in staffs}
        bar_hands: list[str] = []
        bar_spans: list[list[tuple[int, str]]] = []
        for staff_id in staffs:
            staff_active = [n for n in active if n["staff"] == staff_id]
            attacks: dict[int, list[dict[str, Any]]] = collections.defaultdict(list)
            for n in staff_active:
                if n["on"] < ms - 1e-6 or n["on"] >= me - 1e-6:
                    continue
                au = int(round((n["on"] - ms) * grid))
                au = max(0, min(bar_units - 1, au))
                attacks[au].append(n)

            # 只接收上一小节真的延到小节线、且本小节该拍没有新起音重叠的音符。
            events: list[dict[str, Any]] = []
            if 0 not in attacks:
                incoming = [
                    n
                    for n in staff_active
                    if n["on"] < ms - 1e-6 and note_ids[id(n)] in pending_continue[staff_id]
                ]
                if incoming:
                    labels = {pending_continue[staff_id][note_ids[id(n)]] for n in incoming}
                    if len(labels) == 1:
                        events.append({"u": 0, "notes": incoming, "from_label": next(iter(labels))})
                    else:
                        events.append({"u": 0, "notes": incoming})
            for u in sorted(attacks):
                events.append({"u": u, "notes": attacks[u]})
            events.sort(key=lambda e: e["u"])

            tokens: list[str] = []
            spans: list[tuple[int, str]] = []
            cursor = 0

            def append_tokens(new_tokens: list[str]) -> None:
                nonlocal cursor
                for tok in new_tokens:
                    spans.append((cursor, tok))
                    tokens.append(tok)
                    cursor += token_units(tok)

            for ei, ev in enumerate(events):
                u = int(ev["u"])
                if u > cursor:
                    append_tokens(emit_rest(u - cursor))
                    if cursor != u:
                        raise ValueError(f"休止符时值累计不一致：期望 {u} 格，实际 {cursor} 格")
                next_u = int(events[ei + 1]["u"]) if ei + 1 < len(events) else bar_units
                min_end_units = bar_units
                for n in ev["notes"]:
                    en = min(float(n["end"]), me)
                    ue = int(round((en - ms) * grid))
                    if ue <= u:
                        ue = u + 1
                    min_end_units = min(min_end_units, ue)
                dur = max(1, min(next_u, min_end_units) - u)

                reaches_barline = u + dur >= bar_units
                # 5/13 格这类时值末尾会用 1 格休止补足，音符本体没顶到小节线；
                # 这时若再挂跨小节连音，上一音和下一音之间会隔着休止而无法合并，干脆不接。
                tail_rest = k_units_remainder(dur) > 0
                continuing = (
                    [n for n in ev["notes"] if n["end"] > me + 1e-6]
                    if reaches_barline and not tail_rest
                    else []
                )
                from_label = ev.get("from_label")
                label: str | None = None
                if from_label or continuing:
                    tie_seq += 1
                    label = f"t{tie_seq}"
                if from_label and label:
                    ties_by_staff[staff_id].append((from_label, label))
                if label and continuing:
                    for n in continuing:
                        next_continue[staff_id][note_ids[id(n)]] = label

                pitches = sorted({int(n["pitch"]) for n in ev["notes"]})
                mark_here = pending_mark if staff_id == staffs[0] else None
                append_tokens(emit_event(pitches, dur, bar_tonic, mark_here, label))
                if cursor != u + dur:
                    raise ValueError(f"事件时值累计不一致：期望 {u + dur} 格，实际 {cursor} 格")
                if mark_here:
                    pending_mark = None
                if len(pitches) > 1:
                    stats["chord_events"] += 1
                    stats["chord_notes"] += len(pitches)
                else:
                    stats["single_events"] += 1
            if cursor < bar_units:
                append_tokens(emit_rest(bar_units - cursor))
            if cursor != bar_units:
                raise ValueError(f"小节时值累计不一致：期望 {bar_units} 格，实际 {cursor} 格")
            bar_hands.append(" ".join(tokens))
            bar_spans.append(spans)
            stats["active_note_count"] += len(
                [
                    n
                    for n in staff_active
                    if n["on"] >= ms - 1e-6 and n["on"] < me - 1e-6
                ]
            )
        bars.append(bar_hands)
        token_spans.append(bar_spans)
        pending_continue = next_continue
    if with_ties and with_token_spans:
        return bars, dict(stats), ties_by_staff, token_spans
    if with_ties:
        return bars, dict(stats), ties_by_staff
    if with_token_spans:
        return bars, dict(stats), token_spans
    return bars, dict(stats)


def _interp_bpm(bpms: list[float], t: float, span_qn: float) -> float:
    """在等间距 BPM 锚点上线性插值；t 为相对曲线起点的 QN。"""
    if len(bpms) == 1 or span_qn <= 0:
        return float(bpms[0])
    x = max(0.0, min(float(len(bpms) - 1), t / span_qn * (len(bpms) - 1)))
    i = min(int(math.floor(x)), len(bpms) - 2)
    frac = x - i
    return float(bpms[i]) * (1.0 - frac) + float(bpms[i + 1]) * frac


def _fmt_num(v: float) -> str:
    return f"{v:.2f}".rstrip("0").rstrip(".")


def plan_tempo_curve(
    bpms: list[float],
    *,
    span_qn: float,
    start_bar: int,
    token_spans: list[list[list[tuple[int, str]]]],
    bar_qn: float,
    grid: int = GRID,
) -> dict[str, Any]:
    """把逐拍/等距 BPM 锚点转成 jpFun 新版 `@tempoCurve(from, to, text, ...deltas)` 的控制点。

    新版端点由音符/休止/增时线上的标签决定，因此曲线最多覆盖到末小节最后一个可挂标签的
    非连音记号起点（通常距小节线不超过一拍）；这里按实际标签跨度重采样，避免把整曲曲线
    压缩到更短的区间。返回里的 `targets` 是各段终点的绝对 BPM，调用方再减去曲线起点
    实际速度得到相对偏移。
    """
    if len(bpms) < 2:
        raise ValueError("tempo curve 至少需要 2 个 BPM 锚点")
    if span_qn <= 0:
        raise ValueError("tempo curve 的 span_qn 必须大于 0")
    start_idx = start_bar - 1
    total_bars = len(token_spans)
    if not 0 <= start_idx < total_bars:
        raise ValueError(f"curve start_bar={start_bar} 超出 1..{total_bars}")
    covered_bars = max(1, int(math.ceil(span_qn / bar_qn - 1e-6)))
    end_idx = start_idx + covered_bars - 1
    if end_idx >= total_bars:
        raise ValueError(
            f"tempo curve 范围超出谱面：从第 {start_bar} 小节起 span_qn={span_qn:g}，共 {total_bars} 小节"
        )
    limit_units = (span_qn - (end_idx - start_idx) * bar_qn) * grid
    anchor_step = span_qn / (len(bpms) - 1)

    best_aligned: tuple[int, int, int, float] | None = None
    best_any: tuple[int, int, int, float] | None = None
    for hand in range(len(token_spans[start_idx])):
        start_spans = token_spans[start_idx][hand]
        if not start_spans or start_spans[0][0] != 0:
            continue
        if re.search(r"@t\d+$", start_spans[0][1]):
            continue
        for j, (u, tok) in enumerate(token_spans[end_idx][hand]):
            if u > limit_units + 1e-6:
                continue
            # jpFun 一个记号只能挂一个标签；已有连音标签的记号不能复用为速度曲线端点。
            if re.search(r"@t\d+$", tok):
                continue
            candidate_qn = (end_idx - start_idx) * bar_qn + u / grid
            aligned = abs(candidate_qn / anchor_step - round(candidate_qn / anchor_step)) < 1e-6
            if best_any is None or u > best_any[0]:
                best_any = (u, hand, j, candidate_qn)
            if aligned and (best_aligned is None or u > best_aligned[0]):
                best_aligned = (u, hand, j, candidate_qn)
    if best_any is None:
        raise ValueError("tempo curve 找不到可挂端点标签的音符/休止符")
    # 新版 `@tempoCurve` 会把区间按控制点数量等分；端点落在原锚点整数倍上时
    # 才能无漂移地逐点还原。优先取最近的对齐记号（允许让出最多两个锚点间隔），
    # 否则退回最后一个记号并把曲线按实际端点均匀重采样。
    if best_aligned is not None and best_aligned[3] > 0 and best_any[3] - best_aligned[3] <= 2 * anchor_step + 1e-6:
        end_u, hand, end_j, end_qn = best_aligned
    else:
        end_u, hand, end_j, end_qn = best_any
    if end_qn <= 1e-6:
        raise ValueError("tempo curve 的实际标签跨度必须大于 0")

    n_seg = max(1, int(math.ceil(end_qn / anchor_step - 1e-9)))
    step = end_qn / n_seg
    targets = [_interp_bpm(bpms, j * step, span_qn) for j in range(1, n_seg + 1)]
    return {
        "start_bar_idx": start_idx,
        "end_bar_idx": end_idx,
        "hand": hand,
        "start_token_idx": 0,
        "end_token_idx": end_j,
        "from_label": "tc0",
        "to_label": "tc1",
        "end_qn": end_qn,
        "targets": targets,
    }


def attach_token_label(tok: str, label: str) -> str:
    """给 build_bars 生成的单个记号挂标签（短音符后缀在标签前，如 `1/@tc0`）。"""
    if re.search(r"@t\d+$", tok):
        raise ValueError(f"记号已有标签，不能再挂 {label}：{tok!r}")
    return f"{tok}@{label}"


def build_jpfun(
    musicxml: str | Path,
    out_jp: str | Path,
    *,
    title: str = "",
    subtitle: str = "",
    comments: list[str] | None = None,
    tempo: float = 75.0,
    key: str | None = None,
    key_changes: dict[int, str] | str | None = None,
    meter: tuple[int, int] | None = None,
    score_midi: str | Path | None = None,
    curve: dict[str, Any] | None = None,
    bars_per_line: int | None = None,
    line_budget: int = LINE_BUDGET,
    page_width: int = 794,
    page_height: int = 1123,
    hand_names: tuple[str, str] = ("右手", "左手"),
) -> dict[str, Any]:
    """从 MusicXML 生成 `.jp`。

    curve 形如：
        {"start_bar": 63, "span_qn": 14, "bpms": [75.0, 58.6, ...], "text": "rit."}
    其中 start_bar 是去掉首尾空小节后的 1 起始小节号。

    bars_per_line 为 None 时按密度自适应断行（最多 6 小节/行）；给正整数则固定每行几小节。
    """
    if bars_per_line is not None and bars_per_line <= 0:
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

    changes: dict[int, str] = {}
    if key_changes:
        if isinstance(key_changes, str):
            for part in key_changes.split(","):
                if not part.strip():
                    continue
                bar_s, key_s = part.split(":", 1)
                changes[int(bar_s)] = key_s.strip()
        else:
            changes = {int(k): str(v) for k, v in key_changes.items()}
    total_bars = len(score_data["measure_bounds"])
    for bar_no, key_s in changes.items():
        if not 1 <= bar_no <= total_bars:
            raise ValueError(f"调号变化小节超出范围：第 {bar_no} 小节（共 {total_bars} 小节）")
        key_to_pc(key_s)
    if 1 in changes:
        key_name = changes[1]
        tonic_pc = key_to_pc(str(key_name))
    tonic_by_bar: dict[int, int] = {}
    active_tonic = tonic_pc
    for bar_no in range(1, total_bars + 1):
        if bar_no in changes:
            active_tonic = key_to_pc(changes[bar_no])
        tonic_by_bar[bar_no] = active_tonic
    bar_marks = {
        bar_no: f'@mod("1={key_s}")'
        for bar_no, key_s in changes.items()
        if bar_no != 1
    }
    bars, stats, ties_by_staff, token_spans = build_bars(
        score_data,
        tonic_pc,
        tonic_by_bar=tonic_by_bar,
        bar_marks=bar_marks if changes else None,
        with_ties=True,
        with_token_spans=True,
    )
    break_after = plan_line_breaks(bars, bars_per_line, line_budget=line_budget)
    display_tokens = [
        [[tok for _, tok in spans] for spans in bar_spans]
        for bar_spans in token_spans
    ]

    bpms: list[float] = []
    curve_text = ""
    curve_plan: dict[str, Any] | None = None
    curve_call: str | None = None
    display_tempo = float(tempo)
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
        bar_qn_val = float(score_data["bar_qn"])
        curve_plan = plan_tempo_curve(
            bpms,
            span_qn=float(span_qn),
            start_bar=start_bar,
            token_spans=token_spans,
            bar_qn=bar_qn_val,
        )
        full_song = start_bar == 1 and abs(float(curve.get("start_qn", 0.0))) < 1e-6
        if full_song:
            # 新版曲线以曲线起点的当前速度为基准；整曲曲线直接从第一拍开始，
            # 把谱头速度设为曲线起点 BPM，后续偏移量才能得到绝对 BPM。
            if float(bpms[0]) <= 0:
                raise ValueError("tempo curve 的起始 BPM 必须为正数")
            display_tempo = float(bpms[0])
        base_bpm = display_tempo if full_song else float(tempo)
        deltas = [target - base_bpm for target in curve_plan["targets"]]
        for bar_idx, token_idx, label in (
            (curve_plan["start_bar_idx"], curve_plan["start_token_idx"], curve_plan["from_label"]),
            (curve_plan["end_bar_idx"], curve_plan["end_token_idx"], curve_plan["to_label"]),
        ):
            hand = curve_plan["hand"]
            display_tokens[bar_idx][hand][token_idx] = attach_token_label(
                display_tokens[bar_idx][hand][token_idx], label
            )
        escaped_text = curve_text.replace("\\", "\\\\").replace('"', '\\"')
        deltas_arg = ", ".join(_fmt_num(delta) for delta in deltas)
        curve_call = (
            f'@tempoCurve({curve_plan["from_label"]}, {curve_plan["to_label"]}, '
            f'"{escaped_text}"'
            + (f", {deltas_arg})" if deltas_arg else ")")
        )

    display_bars = [
        [" ".join(toks) for toks in bar_tokens] for bar_tokens in display_tokens
    ]
    comment_lines = [
        f"% {part.strip()}"
        for item in (comments or [])
        for part in str(item).splitlines()
        if part.strip()
    ]
    lines = [
        *comment_lines,
        f'@page({page_width}, {page_height}, left=32px, right=32px, barNumbering="1")',
        f"H.title: {title or '未命名钢琴谱'}",
    ]
    if subtitle:
        lines.append(f"H.subtitle: {subtitle}")
    lines.append(f"H.signature: 1={key_name} {num}/{den}")
    lines.append(f"H.tempo: {display_tempo:g}")
    lines.extend(["", "V{}:"])

    for hand_idx, name in enumerate(hand_names):
        lines.append(f"N({name}): {{")
        body_lines: list[str] = []
        current: list[str] = []

        def flush_current() -> None:
            if current:
                body_lines.append(" ".join(current))
                current.clear()

        for bi, bar in enumerate(display_bars):
            bar_no = bi + 1
            if bar_no in changes and bar_no != 1:
                key_s = changes[bar_no]
                flush_current()
                body_lines.append(f"@key({key_s}4, size=0px)")
            current.append(bar[hand_idx] + " |")
            if bi in break_after:
                current.append("@br()")
                flush_current()
        flush_current()
        for tie_a, tie_b in ties_by_staff.get(score_data["staffs"][hand_idx], []):
            body_lines.append(f"@tie({tie_a}, {tie_b})")
        if curve_plan is not None and curve_call and curve_plan["hand"] == hand_idx:
            body_lines.append(curve_call)
        lines.extend(body_lines)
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
        "key_changes": {str(k): v for k, v in sorted(changes.items())},
        "meter": f"{num}/{den}",
        "stats": stats,
        "curve_anchors": len(bpms),
        "curve_segments": 1 if curve_plan else 0,
        "curve_end_qn": curve_plan["end_qn"] if curve_plan else 0.0,
        "ties": sum(len(v) for v in ties_by_staff.values()),
        "line_breaks": len(break_after),
    }
