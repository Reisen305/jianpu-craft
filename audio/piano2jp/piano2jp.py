#!/usr/bin/env python3
"""钢琴演奏 MIDI → PM2S 量化 → MuseScore MusicXML → jpFun 双手简谱。

子命令：
  quantize   演奏 MIDI（如 Transkun V2 输出）→ PM2S 量化 score.mid + summary.json
  fixed-midi 把带速度变化的 score.mid 压成固定 BPM MIDI（方便 MuseScore 导入）
  musicxml   固定 BPM MIDI → MusicXML（调用 MuseScore 4 命令行）
  jp         MusicXML + score.mid → 两行右手/左手 `.jp`（含片尾 @tempoCurve）
  all        从演奏 MIDI 一次跑完 quantize → musicxml → jp

示例见 audio/piano2jp/README.md。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import mido  # noqa: E402

from build_jpfun import build_jpfun, load_score_data  # noqa: E402
from tempo_curve import extract_tempo_anchors, fit_tempo_curve  # noqa: E402


def _json_print(obj: dict) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def make_fixed_tempo_midi(
    score_midi: str | Path,
    out_midi: str | Path,
    bpm: float,
) -> Path:
    """复制 MIDI 并去掉所有原速度事件，只保留 bpm 对应的单一 set_tempo。"""
    if bpm <= 0:
        raise ValueError("bpm 必须大于 0")
    src = Path(score_midi).expanduser().resolve()
    out = Path(out_midi).expanduser().resolve()
    if not src.is_file():
        raise FileNotFoundError(f"找不到 MIDI：{src}")
    mid = mido.MidiFile(str(src))
    fixed = mido.MidiFile(type=mid.type, ticks_per_beat=mid.ticks_per_beat)
    tempo_us = int(round(mido.bpm2tempo(float(bpm))))
    for ti, track in enumerate(mid.tracks):
        events: list[tuple[int, int, mido.Message]] = []
        t = 0
        for msg in track:
            t += msg.time
            if msg.type == "set_tempo":
                continue
            order = 2 if msg.type == "end_of_track" else 1
            events.append((t, order, msg))
        if ti == 0:
            events.append((0, 0, mido.MetaMessage("set_tempo", tempo=tempo_us)))
        events.sort(key=lambda item: (item[0], item[1]))
        new_track = mido.MidiTrack()
        prev = 0
        for abs_t, _, msg in events:
            msg = msg.copy(time=abs_t - prev)
            new_track.append(msg)
            prev = abs_t
        fixed.tracks.append(new_track)
    out.parent.mkdir(parents=True, exist_ok=True)
    fixed.save(str(out))
    return out


def find_musescore(explicit: str | None = None) -> Path:
    candidates: list[str] = []
    if explicit:
        candidates.append(explicit)
    if os.environ.get("MUSESCORE"):
        candidates.append(os.environ["MUSESCORE"])
    for name in ("musescore", "mscore", "MuseScore4", "MuseScore4.exe"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    for env_name in ("ProgramFiles", "ProgramFiles(x86)"):
        base = os.environ.get(env_name)
        if base:
            for rel in (
                "MuseScore 4/bin/MuseScore4.exe",
                "MuseScore 4/bin/musescore.exe",
                "MuseScore 3/bin/MuseScore3.exe",
            ):
                candidates.append(str(Path(base) / rel))
    for cand in candidates:
        p = Path(cand).expanduser()
        if p.is_file():
            return p.resolve()
    raise FileNotFoundError(
        "找不到 MuseScore 命令行程序；请安装 MuseScore 4 或用 --musescore 指定可执行文件"
    )


def midi_to_musicxml(
    score_midi: str | Path,
    out_musicxml: str | Path,
    *,
    bpm: float = 75.0,
    fixed_midi: str | Path | None = None,
    musescore: str | None = None,
) -> dict:
    out = Path(out_musicxml).expanduser().resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    if fixed_midi is None:
        fixed = out.with_name(out.stem + f".fixed{int(round(bpm))}.mid")
    else:
        fixed = Path(fixed_midi).expanduser().resolve()
    make_fixed_tempo_midi(score_midi, fixed, bpm)
    exe = find_musescore(musescore)
    cmd = [str(exe), "-o", str(out), str(fixed)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if proc.returncode != 0 or not out.is_file():
        raise RuntimeError(
            "MuseScore 导出 MusicXML 失败：\n"
            f"cmd: {' '.join(cmd)}\nstdout: {proc.stdout[-2000:]}\nstderr: {proc.stderr[-2000:]}"
        )
    return {"musicxml": str(out), "fixed_midi": str(fixed), "musescore": str(exe)}


def _curve_beats_in_qn(summary: dict) -> tuple[list[float], float]:
    """把 summary 中的逐拍时间换算到 QN 速度曲线锚点。

    ref_quantize 的 beats 按拍号分母计数（6/8 是八分拍、2/2 是二分拍），
    而 jpFun 的 @tempoCurve 始终以四分音符为时间单位，因此这里先在拍点时间上
    插值出等距 QN 锚点，并返回真实 QN 跨度，避免 6/8 曲线被拉长一倍、BPM 翻倍。
    """
    beats = [float(x) for x in summary.get("beats") or []]
    if len(beats) < 2:
        raise ValueError("curve 摘要里缺少 beats（至少需要 2 个拍点）")
    meter = summary.get("meter")
    total_bars = summary.get("total_bars")
    if not meter or not total_bars:
        return fit_tempo_curve(beats), float(len(beats) - 1)

    num, den = (int(x) for x in str(meter).replace(" ", "").split("/"))
    beat_qn = 4.0 / den
    total_qn = float(total_bars) * num * beat_qn
    positions = [i * beat_qn for i in range(len(beats))]
    if abs(beat_qn - 1.0) < 1e-9 and len(beats) == int(round(total_qn)) + 1:
        return fit_tempo_curve(beats), total_qn

    import numpy as np

    # 新版 jpFun 的连续速度曲线没有 512 点上限，锚点间隔不必强撑到 1 QN：
    # 6/8 等八分拍乐曲按 0.5 QN 采样，才能保留拍内速度突变（否则拟合会把
    # 拍内 rubato 抹平，尾部位置可差出 1 秒以上）。
    spacing = min(1.0, beat_qn)
    intervals = max(1, int(round(total_qn / spacing)))
    qn_points = np.linspace(0.0, total_qn, intervals + 1)
    times = np.interp(qn_points, positions, beats)
    interval_qn = total_qn / intervals
    bpms = [bpm * interval_qn for bpm in fit_tempo_curve(list(times))]
    return bpms, total_qn


def _resolve_curve(args: argparse.Namespace) -> dict | None:
    """根据参数、拍点摘要或 MusicXML 小节位置构造 build_jpfun 需要的 curve。"""
    curve_summary = getattr(args, "curve_summary", None)
    if curve_summary:
        summary = json.loads(Path(curve_summary).read_text(encoding="utf-8"))
        if len(summary.get("beats") or []) < 2:
            raise ValueError("curve 摘要里缺少 beats（至少需要 2 个拍点）")
        beat_values, span_qn = _curve_beats_in_qn(summary)
        return {
            "start_bar": 1,
            "start_qn": 0.0,
            "end_qn": span_qn,
            "span_qn": span_qn,
            "bpms": beat_values,
            "text": args.curve_text,
        }
    if not args.curve_start_bar and args.curve_start_qn is None:
        return None
    if not args.score_midi:
        raise ValueError("要生成速度曲线需要 --score-midi")
    if args.curve_start_qn is not None or args.curve_end_qn is not None:
        if args.curve_start_qn is None or args.curve_end_qn is None:
            raise ValueError("--curve-start-qn 和 --curve-end-qn 需要同时给出")
        start_qn = float(args.curve_start_qn)
        end_qn = float(args.curve_end_qn)
        start_bar = args.curve_start_bar or 1
    else:
        data = load_score_data(args.musicxml)
        bar_qn = data["bar_qn"]
        first_qn = data["first_bar_start_qn"]
        bar_count = len(data["measure_bounds"])
        start_bar = int(args.curve_start_bar)
        end_bar = int(args.curve_end_bar or bar_count)
        if not (1 <= start_bar <= end_bar <= bar_count):
            raise ValueError(
                f"curve 小节范围非法：{start_bar}..{end_bar}（共 {bar_count} 小节）"
            )
        start_qn = first_qn + (start_bar - 1) * bar_qn
        end_qn = first_qn + end_bar * bar_qn
    span_qn = end_qn - start_qn
    anchor_step = float(args.curve_step)
    bpms = extract_tempo_anchors(
        args.score_midi,
        start_qn,
        end_qn,
        window_qn=float(args.curve_window),
        step_qn=anchor_step,
        decimals=1,
        start_bpm=(
            float(args.curve_start_bpm)
            if args.curve_start_bpm is not None
            else float(args.tempo)
        ),
    )
    return {
        "start_bar": start_bar,
        "start_qn": start_qn,
        "end_qn": end_qn,
        "span_qn": span_qn,
        "bpms": bpms,
        "text": args.curve_text,
    }


def _add_curve_args(p: argparse.ArgumentParser) -> None:
    group = p.add_argument_group("片尾速度曲线（@tempoCurve）")
    group.add_argument(
        "--curve-start-bar",
        type=int,
        default=None,
        help="从第几小节开始展开速度曲线（去掉首尾空小节后的 1 起始小节号）",
    )
    group.add_argument(
        "--curve-end-bar",
        type=int,
        default=None,
        help="曲线结束小节（含）；默认到最后一小节",
    )
    group.add_argument("--curve-start-qn", type=float, default=None, help="直接指定起始 QN")
    group.add_argument("--curve-end-qn", type=float, default=None, help="直接指定结束 QN")
    group.add_argument("--curve-window", type=float, default=1.5, help="平均 BPM 窗口（QN）")
    group.add_argument("--curve-step", type=float, default=0.5, help="锚点间隔（QN）")
    group.add_argument(
        "--curve-start-bpm",
        type=float,
        default=None,
        help="首锚点 BPM；默认用 --tempo，避免小节边界硬跳",
    )
    group.add_argument("--curve-text", default="rit.", help="谱面显示文字，默认 rit.；空字符串表示不显示")
    group.add_argument(
        "--curve-summary",
        default=None,
        help="用 ref_quantize.py 生成的 summary.json 里的 beats 拟合全曲速度曲线",
    )


def _add_build_args(p: argparse.ArgumentParser) -> None:
    p.add_argument("--musicxml", required=True, help="MusicXML 或量化后的 score.mid（双手谱推荐直接给 score.mid）")
    p.add_argument("--out", required=True, help="输出 .jp 路径")
    p.add_argument("--score-midi", default=None, help="PM2S 量化 score.mid（提供调号/拍号/速度曲线）")
    p.add_argument("--title", default="", help="谱面标题")
    p.add_argument("--subtitle", default="", help="副标题")
    p.add_argument("--comment", action="append", default=None, help="写入 .jp 顶部的注释（可重复，按 % 注释行输出，不上谱面）")
    p.add_argument("--tempo", type=float, default=75.0, help="谱头显示的基准速度 BPM，默认 75")
    p.add_argument("--key", default=None, help="覆盖调性，如 Ab；默认读 score.mid")
    p.add_argument("--key-changes", default=None, help='中途调号变化，如 "37:E"；多个用逗号分隔')
    p.add_argument("--meter", default=None, help="覆盖拍号，如 2/4；默认读 score.mid")
    p.add_argument("--bars-per-line", type=int, default=None, help="每行最多小节数；缺省按密度自适应（最多 6 小节），显式给 N 则固定每行 N 小节")
    p.add_argument("--page-width", type=int, default=794, help="A4 页宽（px），默认 794")
    p.add_argument("--page-height", type=int, default=1123, help="A4 页高（px），默认 1123")
    _add_curve_args(p)


def cmd_quantize(args: argparse.Namespace) -> int:
    from pm2s_quantize import quantize, write_summary

    perf = Path(args.performance_midi).expanduser().resolve()
    out = (
        Path(args.out_midi).expanduser().resolve()
        if args.out_midi
        else perf.with_name(perf.stem + ".score.mid")
    )
    summary = quantize(
        perf,
        out,
        args.pm2s_repo,
        start_time=args.start_time,
        end_time=args.end_time,
    )
    summary_path = (
        Path(args.summary).expanduser().resolve()
        if args.summary
        else out.with_name("summary.json")
    )
    write_summary(summary, summary_path)
    summary["summary"] = str(summary_path)
    _json_print(summary)
    return 0


def cmd_fixed_midi(args: argparse.Namespace) -> int:
    out = make_fixed_tempo_midi(args.score_midi, args.out_midi, args.bpm)
    _json_print({"fixed_midi": str(out), "bpm": args.bpm})
    return 0


def cmd_musicxml(args: argparse.Namespace) -> int:
    _json_print(
        midi_to_musicxml(
            args.score_midi,
            args.out_musicxml,
            bpm=args.bpm,
            fixed_midi=args.fixed_midi,
            musescore=args.musescore,
        )
    )
    return 0


def cmd_jp(args: argparse.Namespace) -> int:
    curve = _resolve_curve(args)
    result = build_jpfun(
        args.musicxml,
        args.out,
        title=args.title,
        subtitle=args.subtitle,
        comments=args.comment,
        tempo=args.tempo,
        key=args.key,
        key_changes=args.key_changes,
        meter=args.meter,
        score_midi=args.score_midi,
        curve=curve,
        bars_per_line=args.bars_per_line,
        page_width=args.page_width,
        page_height=args.page_height,
    )
    if curve:
        result["curve_start_bar"] = curve["start_bar"]
        result["curve_span_qn"] = curve["span_qn"]
        result["curve_bpms"] = curve["bpms"]
    _json_print(result)
    return 0


def cmd_all(args: argparse.Namespace) -> int:
    from pm2s_quantize import quantize, write_summary

    perf = Path(args.performance_midi).expanduser().resolve()
    out_dir = Path(args.out_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    score_mid = out_dir / "score.mid"
    summary = quantize(
        perf,
        score_mid,
        args.pm2s_repo,
        start_time=args.start_time,
        end_time=args.end_time,
    )
    write_summary(summary, out_dir / "summary.json")
    score_musicxml = out_dir / "score.musicxml"
    xml_info = midi_to_musicxml(
        score_mid,
        score_musicxml,
        bpm=args.fixed_bpm if args.fixed_bpm is not None else args.tempo,
        musescore=args.musescore,
    )
    args.musicxml = str(score_musicxml)
    args.score_midi = str(score_mid)
    curve = _resolve_curve(args)
    out_jp = Path(args.out).expanduser().resolve() if args.out else out_dir / f"{perf.stem}.2hands.attack.jp"
    jp_result = build_jpfun(
        score_musicxml,
        out_jp,
        title=args.title,
        subtitle=args.subtitle,
        comments=args.comment,
        tempo=args.tempo,
        key=args.key,
        key_changes=args.key_changes,
        meter=args.meter,
        score_midi=score_mid,
        curve=curve,
        bars_per_line=args.bars_per_line,
        page_width=args.page_width,
        page_height=args.page_height,
    )
    if curve:
        jp_result["curve_start_bar"] = curve["start_bar"]
        jp_result["curve_span_qn"] = curve["span_qn"]
        jp_result["curve_bpms"] = curve["bpms"]
    _json_print(
        {
            "quantize": summary,
            "musicxml": xml_info,
            "jp": jp_result,
            "summary": str(out_dir / "summary.json"),
        }
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        description="钢琴演奏 MIDI → PM2S 量化 → MuseScore MusicXML → jpFun 双手简谱"
    )
    sub = ap.add_subparsers(dest="command", required=True)

    p = sub.add_parser("quantize", help="演奏 MIDI → PM2S 量化 score.mid")
    p.add_argument("--performance-midi", required=True)
    p.add_argument("--out-midi", default=None, help="默认与输入同目录的 <name>.score.mid")
    p.add_argument("--pm2s-repo", required=True, help="PM2S 仓库根目录（包含 pm2s/）")
    p.add_argument("--start-time", type=float, default=0.0)
    p.add_argument("--end-time", type=float, default=None, help="默认取输入 MIDI 长度 + 0.5s")
    p.add_argument("--summary", default=None, help="默认写到 score.mid 同目录的 summary.json")
    p.set_defaults(func=cmd_quantize)

    p = sub.add_parser("fixed-midi", help="score.mid → 固定 BPM MIDI")
    p.add_argument("--score-midi", required=True)
    p.add_argument("--out-midi", required=True)
    p.add_argument("--bpm", type=float, default=75.0)
    p.set_defaults(func=cmd_fixed_midi)

    p = sub.add_parser("musicxml", help="固定 BPM MIDI → MusicXML（MuseScore 4）")
    p.add_argument("--score-midi", required=True)
    p.add_argument("--out-musicxml", required=True)
    p.add_argument("--bpm", type=float, default=75.0)
    p.add_argument("--fixed-midi", default=None, help="固定 BPM MIDI 输出路径；默认放 MusicXML 旁边")
    p.add_argument("--musescore", default=None, help="MuseScore 可执行文件路径")
    p.set_defaults(func=cmd_musicxml)

    p = sub.add_parser("jp", help="MusicXML + score.mid → 双手简谱 .jp")
    _add_build_args(p)
    p.set_defaults(func=cmd_jp)

    p = sub.add_parser("all", help="演奏 MIDI → 一次跑完所有步骤")
    p.add_argument("--performance-midi", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--pm2s-repo", required=True)
    p.add_argument("--out", default=None, help="输出 .jp；默认 <out-dir>/<输入名>.2hands.attack.jp")
    p.add_argument("--start-time", type=float, default=0.0)
    p.add_argument("--end-time", type=float, default=None)
    p.add_argument("--fixed-bpm", type=float, default=None, help="MuseScore 导入用固定速度；默认用 --tempo")
    p.add_argument("--musescore", default=None)
    p.add_argument("--title", default="", help="谱面标题")
    p.add_argument("--subtitle", default="", help="副标题")
    p.add_argument("--comment", action="append", default=None, help="写入 .jp 顶部的注释（可重复，按 %% 注释行输出，不上谱面）")
    p.add_argument("--tempo", type=float, default=75.0, help="谱头基准速度 BPM，默认 75")
    p.add_argument("--key", default=None)
    p.add_argument("--meter", default=None)
    p.add_argument("--bars-per-line", type=int, default=None, help="每行最多小节数；缺省按密度自适应（最多 6 小节），显式给 N 则固定")
    p.add_argument("--page-width", type=int, default=794)
    p.add_argument("--page-height", type=int, default=1123)
    _add_curve_args(p)
    p.set_defaults(func=cmd_all)

    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return int(args.func(args))
    except Exception as exc:  # noqa: BLE001 - CLI 顶层给出可读错误
        print(f"错误：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())