#!/usr/bin/env python3
"""长歌出厂闸门：转写产物落盘后，用旋律 stem 复核「整段整八度漂移」。

为什么需要它（2026-12-11 窗口规划 A/B）
--------------------------------------
把窗口规划从「固定 hop=100」改成「窗口数最少、前缀不低于 PMIN」后：

* 411.3s 那首 → 2 窗口，快 10%，音高/节拍几乎零差异，干净；
* 624.0s 那首 → 4 窗口，快 26%（950s → 702s），但 **255.6s 之后整首高了 12 个半音**：
  `octave_check` 在音频上判出 38 段、712 个音要 −12，而现行 5 窗口版只被判 4 个短句。

同一套参数，一首干净一首崩 —— 说明这种分叉**没法从 hop/prefix 预测**，只能在产物
生成后用音频复核。另外：`octave_check --apply` 修不回来（B 修完只有 680/1790 个音
与正确版一致，比修前更乱），所以这道闸门**只报警、不改产物**，决定权留给人。

流程
----
1. Refined JSON → `melody_full.lab`（复用 `refined_transcribe.events_to_labs`）；
2. 取旋律 stem：`--stem` 直给 → `<stem-dir>/htdemucs/<曲名>/…` 复用 → 都没有才跑
   demucs（GPU 约 46~64s/首，结果缓存，同一首不重复分离）；
3. `octave_check.analyze` 按段判，再把「间隙 ≤ --chain-gap」的相邻段并成链，只有「一条链
   ≥ --chain-span 秒且 ≥ --chain-notes 音」才算整段漂移（单段短、碎片多的假警报不算）；

用法
----
  # 单独复核一份 JSON（demucs 结果默认缓存在 %TEMP%/octave-guard-stems）
  python audio/octave_guard.py --json 某曲.json --audio 某曲.flac

  # 严格模式，给批处理 / 启动器判退出码
  python audio/octave_guard.py --json … --audio … --strict

  # 已经有 stem（例如曲库里的 .stems），跳过分离
  python audio/octave_guard.py --json … --audio … --stem …/no_vocals.wav

  # 由主转写自动触发：REFINED_OCTAVE_GUARD=warn|strict（默认关）
  python audio/refined_run.py 某曲.flac --model … --device cuda --out-dir 临时目录
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import octave_check as oc  # noqa: E402

DEMUCS_MODEL = "htdemucs"
MIN_NOTES_DEFAULT = 24      # 全曲少于这么多 melody 音就不判（太短没有统计意义）
MIN_SPAN_DEFAULT = 8.0      # 保留给 --min-span 的旧语义（单段展示用）
MIN_RATIO_DEFAULT = 0.10    # 只作报告参考，不再单独触发告警
CHAIN_GAP_DEFAULT = 20.0     # 相邻两段间隙 ≤ 这个秒数就并成同一条链
CHAIN_SPAN_DEFAULT = 120.0   # 一条链要覆盖这么长才算「整段漂移」
CHAIN_NOTES_DEFAULT = 100    # 一条链要落这么多音才算「整段漂移」


def _lab_rows_from_json(json_path: Path) -> tuple[list[tuple[float, float, int]], dict]:
    """Refined JSON → (melody 行, 派生信息)。不落中间文件。"""
    import refined_transcribe as rt

    record = json.loads(json_path.read_text(encoding="utf-8"))
    if "events" not in record:
        raise SystemExit(f"{json_path} 里没有 events（不是 Refined 事件流 JSON？）")
    labs = rt.events_to_labs(record)
    text = labs.get("melody_full.lab", "")
    rows: list[tuple[float, float, int]] = []
    for line in text.splitlines():
        p = line.split()
        if len(p) >= 3:
            try:
                rows.append((float(p[0]), float(p[1]), int(float(p[2]))))
            except ValueError:
                continue
    info = {
        "vocal_notes": len(labs.get("melody_vocal.lab", "").splitlines()),
        "instrumental_notes": len(labs.get("melody_instrumental.lab", "").splitlines()),
        "duration": float(record.get("duration") or 0.0),
    }
    return rows, info


def _stem_paths(stem_dir: Path, audio: Path) -> dict[str, Path]:
    base = stem_dir / DEMUCS_MODEL / audio.stem
    return {"vocals": base / "vocals.wav", "no_vocals": base / "no_vocals.wav"}


def _run_demucs(audio: Path, stem_dir: Path, device: str) -> None:
    """分离人声/伴奏两路；HF 一律离线（联网会白等 5 轮重试）。"""
    try:
        import demucs  # noqa: F401
    except Exception:
        raise SystemExit(
            "没装 demucs，无法分离旋律 stem。装法（同一个 venv）：\n"
            f"  {sys.executable} -m pip install demucs"
        )
    env = dict(os.environ)
    env["HF_HUB_OFFLINE"] = "1"
    cmd = [sys.executable, "-m", "demucs", "--two-stems=vocals",
           "-n", DEMUCS_MODEL, "-d", device, "-o", str(stem_dir), str(audio)]
    print(f"[guard] demucs 分离中（{DEMUCS_MODEL}，device={device}）…", file=sys.stderr, flush=True)
    t0 = time.time()
    r = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        tail = "\n".join((r.stderr or r.stdout or "").strip().splitlines()[-8:])
        raise SystemExit(f"demucs 退出码 {r.returncode}\n{tail}")
    print(f"[guard] demucs 完成（{time.time() - t0:.1f}s）", file=sys.stderr, flush=True)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="长歌出厂闸门：用旋律 stem 复核整段整八度漂移（只报警不改产物）")
    ap.add_argument("--json", required=True, help="Refined 事件流 JSON（{audio,duration,events}）")
    ap.add_argument("--audio", required=True, help="源音频（取旋律 stem 用）")
    ap.add_argument("--stem", default=None, help="已有旋律 stem wav，给了就不再跑 demucs")
    ap.add_argument("--stem-dir", default=None,
                    help="demucs 输出/缓存目录（默认 %%TEMP%%/octave-guard-stems）")
    ap.add_argument("--stem-track", choices=("auto", "vocals", "no_vocals"), default="auto",
                    help="用哪一路当旋律 stem；auto＝按产物里人声/伴奏音符占比选")
    ap.add_argument("--device", default="cpu", help="demucs 设备（cuda / cpu），默认 cpu")
    ap.add_argument("--min-notes", type=int, default=MIN_NOTES_DEFAULT,
                    help="全曲 melody 音少于这个数就不判（太短没有统计意义）")
    ap.add_argument("--chain-gap", type=float, default=CHAIN_GAP_DEFAULT,
                    help="相邻两段间隙 ≤ 这个秒数就并成同一条链")
    ap.add_argument("--chain-span", dest="min_chain_span", type=float, default=CHAIN_SPAN_DEFAULT,
                    help="一条链覆盖多少秒以上才算「整段漂移」")
    ap.add_argument("--chain-notes", dest="min_chain_notes", type=int, default=CHAIN_NOTES_DEFAULT,
                    help="一条链落多少个音以上才算「整段漂移」")
    ap.add_argument("--out", default=None, help="报告 JSON 路径（默认与输入 JSON 同目录）")
    ap.add_argument("--strict", action="store_true", help="命中长段漂移时退出码 6")
    args = ap.parse_args(argv)

    t_start = time.time()
    json_path = Path(args.json).expanduser().resolve()
    audio = Path(args.audio).expanduser().resolve()
    if not json_path.is_file():
        raise SystemExit(f"找不到 JSON：{json_path}")
    if not audio.is_file():
        raise SystemExit(f"找不到音频：{audio}")

    rows, info = _lab_rows_from_json(json_path)
    if len(rows) < args.min_notes:
        print(f"[guard] 旋律只有 {len(rows)} 个音，不判（<{args.min_notes}）")
        return 0

    # ---- 旋律 stem ----
    stem_dir = Path(args.stem_dir).expanduser() if args.stem_dir else \
        Path(tempfile.gettempdir()) / "octave-guard-stems"
    if args.stem:
        stem = Path(args.stem).expanduser().resolve()
        if not stem.is_file():
            raise SystemExit(f"找不到 stem：{stem}")
        stem_how = "given"
    else:
        track = args.stem_track
        if track == "auto":
            track = "vocals" if info["vocal_notes"] > info["instrumental_notes"] else "no_vocals"
        cands = _stem_paths(stem_dir, audio)
        stem = cands[track]
        if stem.is_file():
            stem_how = "cache"
        else:
            _run_demucs(audio, stem_dir, args.device)
            stem_how = "demucs"
        if not stem.is_file():
            raise SystemExit(f"demucs 跑完但没找到 {stem}")

    x, sr = oc.load_wav(str(stem))
    _ev, segs = oc.analyze(rows, x, sr, None, None, 8, 0.75, 3.0)

    # ---- 只认「连续成链」的段 ----
    # 真漂移是一整条时间带（2026-12-11 实测 255.6s→588.8s 一路 −12）；而低音八度撞车
    # 造成的假警报是零散短段（钢琴独奏实测 411s 那首 11 段全是 3~23s）。所以按「相邻段
    # 间隙 ≤ --chain-gap 就并成一链」看链长度，单段够长不再单独作数。
    hits = []
    for a, b, d in segs:
        if d == 0:
            continue
        hits.append({
            "start": round(rows[a][0], 3),
            "end": round(rows[b - 1][1], 3),
            "span": round(rows[b - 1][1] - rows[a][0], 2),
            "notes": b - a,
            "shift": d,
        })

    chains = []
    for h in hits:
        if chains and h["start"] - chains[-1]["end"] <= args.chain_gap:
            c = chains[-1]
            c["end"] = h["end"]
            c["span"] = round(c["end"] - c["start"], 2)
            c["notes"] += h["notes"]
            c["segments"] += 1
        else:
            chains.append(dict(start=h["start"], end=h["end"], span=h["span"],
                               notes=h["notes"], segments=1, shift=h["shift"]))
    flagged = [c for c in chains
               if c["span"] >= args.min_chain_span and c["notes"] >= args.min_chain_notes]
    flagged_any = sum(h["notes"] for h in hits)
    ratio = flagged_any / len(rows) if rows else 0.0
    drifted = bool(flagged)
    duration = info["duration"] or (len(x) / sr)

    print(f"[guard] {json_path.name}：旋律 {len(rows)} 音 / {duration:.1f}s，stem={stem.name}（{stem_how}）")
    if hits:
        print(f"[guard] 判出 {len(hits)} 段偏移，并成 {len(chains)} 链；其中 {len(flagged)} 链够长"
              f"（≥{args.min_chain_span:.0f}s 且 ≥{args.min_chain_notes} 音）；"
              f"合计 {flagged_any} 音（占全曲 {ratio:.1%}，仅作参考）")
        for c in chains:
            mark = "⚠" if c in flagged else " "
            print(f"  {mark} 链 {c['start']:8.1f}s–{c['end']:7.1f}s  {c['span']:6.1f}s  "
                  f"{c['notes']:4d} 音  {c['segments']:2d} 段  {c['shift']:+.0f}")
    else:
        print("[guard] 没有判出整八度偏移")

    report = {
        "json": str(json_path),
        "audio": str(audio),
        "stem": str(stem),
        "stem_source": stem_how,
        "duration": round(duration, 3),
        "notes": len(rows),
        "chain_gap": args.chain_gap,
        "min_chain_span": args.min_chain_span,
        "min_chain_notes": args.min_chain_notes,
        "segments": hits,
        "chains": chains,
        "flagged_chains": len(flagged),
        "shifted_notes": flagged_any,
        "shifted_ratio": round(ratio, 4),
        "flagged": drifted,
        "elapsed_s": round(time.time() - t_start, 1),
    }
    out = Path(args.out).expanduser() if args.out else json_path.with_name(json_path.stem + ".octave_guard.json")
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[guard] 报告：{out}（{report['elapsed_s']}s）")

    if drifted:
        worst = max(flagged, key=lambda c: c["span"])
        print(f"[guard] ⚠ 整段八度漂移：{worst['start']:.1f}s–{worst['end']:.1f}s"
              f"（{worst['span']:.0f}s / {worst['notes']} 音 / {worst['shift']:+.0f}）"
              f"，共 {len(flagged)} 条链 —— 这条产物的旋律不可直接用",
              file=sys.stderr, flush=True)
        return 6 if args.strict else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

