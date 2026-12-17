#!/usr/bin/env python3
"""用 **SheetSage2-Refined** 重跑转写，并写成我们流水线要的那套产物（lab 文件）。

为什么要写这层
--------------
Refined 只输出一份 JSON（`{audio, duration, events:[...]}`），而我们的插件读的是
`beat.lab` / `downbeat.lab` / `melody_*.lab` / `chord.lab` / `key.lab` / `meter.lab` / `structure.lab`。
这里做纯格式转换，**不改任何音乐判断**：

    events[].values.rhythm.meter / .eighth_position  →  beat.lab / downbeat.lab / meter.lab
    events[].values.melody[]（pitch/track/end_time）  →  melody_vocal.lab / melody_instrumental.lab / melody_full.lab
    events[].values.chord                            →  chord.lab（丢掉 N＝无和弦段；整首都是 N 就不写）
    events[].values.key                              →  key.lab
    events[].values.structure                        →  structure.lab

字段语义（实测 2026-10-23）
--------------------------
* `rhythm.meter` 只在**变化时**出现 → 向后沿用；`eighth_position` 是**小节内第几个八分音符**（0 起）。
* 拍号 n/d 下，「小节内第几拍」= eighth_position // (8/d) + 1（4/4 → //2，6/8 → //1）。
* `key` / `chord` / `structure` 同样只在变化时出现，事件时间就是这一段起点。
* `melody[]` 里 `pitch` 已是 0–127 的音高、`track` 0=唱 / 1=奏、`end_time` 是结束时刻。

用法
----
    # 1) 现场跑（默认用安装根下的 models/audio/sheetsage2-refined；
    #    旧布局 ~/sheetref/{model2,ss2ref} 仍会自动识别）
    python tools/audio/refined_transcribe.py --audio 曲子.mp3 --out <歌曲目录> \
        --model <AI>/models/audio/sheetsage2-refined/model \
        --pkg <AI>/models/audio/sheetsage2-refined/SheetSage2-Refined

    # 2) 已经有 JSON
    python tools/audio/refined_transcribe.py --json out.json --out <歌曲目录>

    # 只转换不覆盖（先看会写什么）
    ... --dry-run

写完后照常排版：`node tools/sheet2jp/src/cli.ts <歌曲目录> --source lab`
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path


# ---------------------------------------------------------------- 读
def read_audio_tags(path: str) -> dict:
    """ffprobe 读标题/艺人/专辑，写进 result.json 给谱面和网页当标题用。
    ffmpeg 本来就是 m4a 转码的硬依赖，不为此新增 Python 包；读不到就回空 dict——
    标签是锦上添花，不能挡住转写。"""
    if not path or not Path(path).is_file():
        return {}
    try:
        r = subprocess.run(
            ["ffprobe", "-v", "quiet", "-show_entries",
             "format_tags=title,artist,album", "-of", "json", path],
            capture_output=True, text=True, timeout=30)
        raw = (json.loads(r.stdout or "{}").get("format", {}) or {}).get("tags", {}) or {}
    except Exception:
        return {}
    tags = {str(k).lower(): str(v).strip() for k, v in raw.items()}
    return {k: tags[k] for k in ("title", "artist", "album") if tags.get(k)}


def run_model(audio: str, model: str, pkg: str, device: str = "cpu", key_mode: bool = False) -> dict:
    sys.path.insert(0, str(Path(pkg).expanduser().resolve()))
    import torch  # noqa: F401
    from sheetsage2_refined.pipeline import SheetSage2Refined
    from sheetsage2_refined.transcribe import load_waveform

    m = SheetSage2Refined.load(str(Path(model).expanduser().resolve()), device)
    wave = load_waveform(Path(audio))
    prompts = None
    if key_mode:
        prompts = [("key_mode" if p == "key" else p) for p in m.prompts]
    events = m.transcribe([wave], prompts)[0]
    return {"audio": str(audio), "duration": len(wave) / m.model.sample_rate, "events": events}


# ---------------------------------------------------------------- 转
def events_to_labs(record: dict, sections_json: str | None = None,
                   keys_json: str | None = None, audio_meta: dict | None = None) -> dict[str, str]:
    """把 events 转成各 lab 文件的文本内容"""
    events = record["events"]
    duration = float(record["duration"])

    beats: list[dict] = []
    meters: list[tuple[float, int, int]] = []
    keys: list[tuple[float, str]] = []
    chords: list[tuple[float, str]] = []
    structures: list[tuple[float, str]] = []
    notes: list[dict] = []

    meter = (4, 4)
    key = None
    structure = None
    for ev in events:
        t = float(ev["time"])
        v = ev.get("values", {})
        r = v.get("rhythm")
        if r is not None:
            if r.get("meter"):
                meter = (int(r["meter"][0]), int(r["meter"][1]))
            pos = int(r.get("eighth_position", 0))
            beats.append({"time": t, "meter": meter, "pos": pos})
            if pos == 0:
                meters.append((t, meter[0], meter[1]))
        if "key" in v and v["key"]:
            key = str(v["key"])
            keys.append((t, key))
        if "chord" in v and v["chord"]:
            c = str(v["chord"]).strip()
            # `N` 是和弦头的「无和弦（No Chord）」标记，不是和弦名。与 chords_tsumugi.py
            # 的 `label != "N"` 同口径丢掉：否则整首判 N 时会留下一个全是 N 的 chord.lab
            # 空壳，网页误以为这首歌已经有和弦，该弹的「现场补跑」提示也不再出现。
            if c.upper() != "N":
                chords.append((t, c))
        if "structure" in v and v["structure"]:
            structure = str(v["structure"])
            structures.append((t, structure))
        for n in v.get("melody", []):
            notes.append({
                "start": t,
                "end": float(n.get("end_time", t + 0.05)),
                "pitch": int(n["pitch"]),
                "track": int(n.get("track", 0)),
            })

    # 模型偶发在同一时间戳重复吐拍事件（实测 Rondo & Naide 247~268s 有 5 处零时长拍点）：
    # 零时长拍点没有意义，还会让下游网格自检报 beat-time-not-increasing——
    # 按时间严格递增去重（同一时刻只保留第一个事件），下拍同理
    beats = [b for i, b in enumerate(beats) if i == 0 or b["time"] > beats[i - 1]["time"]]
    meters = [m for i, m in enumerate(meters) if i == 0 or m[0] > meters[i - 1][0]]

    # beat.lab：时间 / 小节内第几拍 / 每小节拍数 / 分母
    out = {}
    beat_rows = []
    for b in beats:
        n, d = b["meter"]
        per_eighth = max(1, 8 // d)
        idx = b["pos"] // per_eighth + 1
        beat_rows.append(f"{b['time']:.6f}\t{min(idx, n)}\t{n}\t{d}")
    out["beat.lab"] = "\n".join(beat_rows) + ("\n" if beat_rows else "")

    # downbeat.lab / meter.lab
    out["downbeat.lab"] = "\n".join(f"{t:.6f}" for t, _, _ in meters) + ("\n" if meters else "")
    out["meter.lab"] = "\n".join(f"{t:.6f}\t{n}\t{d}" for t, n, d in meters) + ("\n" if meters else "")

    # key.lab：段起点 → 下一段起点/结尾
    if keys:
        rows = []
        for i, (t, k) in enumerate(keys):
            end = keys[i + 1][0] if i + 1 < len(keys) else duration
            rows.append(f"{t:.6f}\t{end:.6f}\t{k}")
        out["key.lab"] = "\n".join(rows) + "\n"

    # chord.lab：上面已丢掉 N（无和弦段）。整首一个有效和弦都没吐出来时干脆不写
    # 这个文件——留个全是 N 的空壳只会让网页以为「已经有和弦」，把补跑提示吞掉。
    if chords:
        rows = []
        for i, (t, c) in enumerate(chords):
            end = chords[i + 1][0] if i + 1 < len(chords) else duration
            rows.append(f"{t:.6f}\t{end:.6f}\t{c}")
        out["chord.lab"] = "\n".join(rows) + "\n"

    # structure.lab：0.4.0 段落头优先（分界与解码器一致但无机械 9.8s 劈半），回退解码器
    sec_rows = None
    if sections_json:
        try:
            sj = json.loads(Path(sections_json).read_text(encoding="utf-8"))
            if sj.get("sections"):
                sec_rows = [(float(s["start"]), float(s["end"]), str(s["label"]))
                            for s in sj["sections"]]
        except Exception as e:
            print(f"  [!] 段落头 JSON 读取失败，structure.lab 回退解码器：{e}")
    if sec_rows:
        out["structure.lab"] = "\n".join(
            f"{t:.6f}\t{e:.6f}\t{s}" for t, e, s in sec_rows) + "\n"
    elif structures:
        rows = []
        for i, (t, s) in enumerate(structures):
            end = structures[i + 1][0] if i + 1 < len(structures) else duration
            rows.append(f"{t:.6f}\t{end:.6f}\t{s}")
        out["structure.lab"] = "\n".join(rows) + "\n"

    # key.lab：0.5.0 的调性头优先（整首读 + 围绕每小节的局部读，短暂转调不被抹平），
    # 拿不到就沿用上面解码器那份：调性只影响首调编号和谱面调号标注
    if keys_json:
        try:
            kj = json.loads(Path(keys_json).read_text(encoding="utf-8"))
            if kj.get("keys"):
                out["key.lab"] = "\n".join(
                    f"{float(k['start']):.6f}\t{float(k['end']):.6f}\t{k['key']}"
                    for k in kj["keys"]) + "\n"
                print(f"  [i] key.lab 用调性头（{len(kj['keys'])} 段）："
                      + " ".join(str(k["key"]) for k in kj["keys"]))
        except Exception as e:
            print(f"  [!] 调性头 JSON 读取失败，key.lab 沿用解码器：{e}")

    # melody_*.lab：时间 起 止 音高（第 4 列占位，和 SheetSage2 产物一致）
    def lab_rows(sel):
        return "\n".join(f"{n['start']:.6f}\t{n['end']:.6f}\t{n['pitch']}\t1"
                         for n in sorted(sel, key=lambda x: (x["start"], x["pitch"]))) + "\n"

    vocal = [n for n in notes if n["track"] == 0]
    ins = [n for n in notes if n["track"] == 1]
    if vocal:
        out["melody_vocal.lab"] = lab_rows(vocal)
    if ins:
        out["melody_instrumental.lab"] = lab_rows(ins)
    if notes:
        out["melody_full.lab"] = lab_rows(notes)

    meta = audio_meta or {}
    payload = {
        "audio": Path(record.get("audio", "")).name,
        "duration_seconds": duration,
        "source": "SheetSage2-Refined",
        "refined": {"events": len(events), "beats": len(beats), "downbeats": len(meters),
                    "chords": len(chords), "keys": len(set(k for _, k in keys)),
                    "melody_notes": len(notes),
                    "vocal_notes": len(vocal), "instrumental_notes": len(ins)},
    }
    # 标签里的曲名/艺人落在产物上：谱面标题和网页卡片优先读它，目录名只做兜底
    for k in ("title", "artist", "album"):
        if meta.get(k):
            payload[k] = meta[k]
    out["result.json"] = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    return out


def write_melody_midi(record: dict, path: Path) -> bool:
    """顺手写一份 `notation/song_melody.mid`：钢琴试听/五线谱渲染都要用它定时长。"""
    try:
        import pretty_midi
    except Exception:
        return False
    notes = []
    for ev in record["events"]:
        for n in ev.get("values", {}).get("melody", []):
            start = float(ev["time"])
            end = float(n.get("end_time", start + 0.05))
            if end <= start:
                continue
            notes.append((start, end, int(n["pitch"]), int(n.get("track", 0))))
    if not notes:
        return False
    midi = pretty_midi.PrettyMIDI(resolution=960)
    for track, name in ((0, "Vocal"), (1, "Ins")):
        inst = pretty_midi.Instrument(program=0, name=name)
        for start, end, pitch, tr in notes:
            if tr == track:
                inst.notes.append(pretty_midi.Note(100, pitch, start, end))
        midi.instruments.append(inst)
    path.parent.mkdir(parents=True, exist_ok=True)
    midi.write(str(path))
    return True


def default_refined_paths() -> tuple[str, str]:
    """与启动器/服务端同一套运行时根；旧布局 ~/sheetref 自动兼容"""
    _sb = Path(__file__).resolve().parent.parent / "score-browser"
    if str(_sb) not in sys.path:
        sys.path.insert(0, str(_sb))
    import paths_config as pcfg  # noqa: E402  Refined venv 子进程；纯标准库解析层
    app_root = Path(__file__).resolve().parent.parent
    refined = pcfg.resolve_refined_root(app_root, os.environ, sys.platform)
    env_pkg = (os.environ.get("REFINED_PKG") or "").strip()
    env_model = (os.environ.get("REFINED_MODEL") or "").strip()
    pkg = Path(env_pkg) if env_pkg else refined / "SheetSage2-Refined"
    if not (pkg / "sheetsage2_refined" / "__main__.py").is_file():
        legacy = Path.home() / "sheetref" / "ss2ref"
        if (legacy / "sheetsage2_refined" / "__main__.py").is_file():
            pkg = legacy
    model = Path(env_model) if env_model else refined / "model"
    if not (model / "config.json").is_file():
        legacy = Path.home() / "sheetref" / "model2"
        if (legacy / "config.json").is_file():
            model = legacy
    return str(pkg), str(model)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="SheetSage2-Refined → 我们的 lab 产物")
    ap.add_argument("--json", help="已经跑好的 Refined JSON")
    ap.add_argument("--sections-json", default=None,
                    help="0.4.0 段落头的 JSON（可选）：有则用它写 structure.lab，"
                         "比解码器的 structure prompt 准（后者会把每段机械劈成 ~9.8s 两半）")
    ap.add_argument("--keys-json", default=None,
                    help="0.5.0 调性头的 JSON（可选）：有则用它写 key.lab，"
                         "短暂转调不会被抹平（上游指标：转调 F 0.646 → 0.735）")
    ap.add_argument("--audio", help="音频（没给 --json 时现场跑；给了 --json 时只用它读 ID3/Vorbis 标签）")
    default_pkg, default_model = default_refined_paths()
    ap.add_argument("--model", default=default_model)
    ap.add_argument("--pkg", default=default_pkg)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--key-mode", action="store_true", help="调性带调式（dorian/mixolydian…）")
    ap.add_argument("--out", required=True, help="输出目录（歌曲目录）")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--json-out", help="把原始 Refined JSON 也存一份")
    args = ap.parse_args(argv)

    if args.json:
        record = json.loads(Path(args.json).read_text(encoding="utf-8"))
    elif args.audio:
        record = run_model(args.audio, args.model, args.pkg, args.device, args.key_mode)
        if args.json_out:
            Path(args.json_out).write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    else:
        raise SystemExit("需要 --json 或 --audio")

    tags = read_audio_tags(args.audio or str(record.get("audio", "")))
    labs = events_to_labs(record, sections_json=getattr(args, "sections_json", None),
                          keys_json=getattr(args, "keys_json", None), audio_meta=tags)
    out = Path(args.out).expanduser()
    if tags:
        print("  [i] 标签：" + " / ".join(f"{k}={v}" for k, v in tags.items()))
    print(f"音频 {record.get('audio')}  时长 {record.get('duration'):.1f}s  事件 {len(record['events'])}")
    for name in ("beat.lab", "downbeat.lab", "meter.lab", "key.lab", "chord.lab", "structure.lab",
                 "melody_vocal.lab", "melody_instrumental.lab", "melody_full.lab"):
        if name in labs:
            n = labs[name].count("\n")
            print(f"  {name:26s} {n:5d} 行")
    if args.dry_run:
        print("（--dry-run，未写文件）")
        return 0
    out.mkdir(parents=True, exist_ok=True)
    for name, text in labs.items():
        (out / name).write_text(text, encoding="utf-8")
    if write_melody_midi(record, out / "notation" / "song_melody.mid"):
        print("  notation/song_melody.mid  （给钢琴试听/五线谱定时长）")
    print(f"已写入 {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
