#!/usr/bin/env python3
"""Tsumugi-Chords 的和弦 → 我们的 `chord.lab`。

为什么要这一步
--------------
SheetSage2-Refined 自己的和弦头只到「根音 + 三/七和弦」那一档，斜杠低音与 tension 常丢
（README 口径：slash chords 0.520、tension 召回 0.232）。Tsumugi-Chords 是同一作者的独立和弦模型
（root 0.899 / tetrads 0.818 / slash 0.641），但它读的拍点、下拍、调性**就是 Refined 的产物**。

所以我们不走它自带的 `tsumugi-chords` 命令（那会再跑一遍 beat tracker 和 key head，还要多下 2.8GB 权重），
而是把已经落盘的 `beat.lab` / `downbeat.lab` / `key.lab` 直接当 `info` 喂进
`HeadChords.transcribe(音频, info)`：

* 省掉第二次节拍跟踪——**和弦边界和我们谱面的小节网格严格同源**，不会出现「词按 A 网格排、
  和弦按 B 网格挂」；
* 只需要和弦模型本身（68MB）。

写法（`--notation`）
--------------------
`symbol` 是 lead sheet 的流行名（`Am7/G`、`Bm7-5`、`G7(b9)`），低音是真音名、根音按当前调拼；
`harte` 是 mir_eval 口径（`A:min7/b7`），也就是我们原来 `chord.lab` 里的写法（低音写度数 `b7`，
根音恒用升号）。谱面上给人读用 `symbol`。

默认只把结果打到 stdout（**只读**，不动产物）；接线时才用 `--out <歌曲目录>/chord.lab` 覆盖。
设备默认 `auto`：本机有可见的 GPU（这台机器是 ROCm，`torch.cuda.is_available()` 为真即算）就走卡，
否则 CPU。整首 197 秒的歌实测 GPU 15 秒 / CPU 81 秒，峰值显存 2.0GiB——它按 30 秒窗口前向，
不像整首音符转写那样会撑爆显存。
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path


def lab_rows(path: Path) -> list[list[str]]:
    if not path.is_file():
        return []
    return [line.split("\t") for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> int:
    p = argparse.ArgumentParser(description="Tsumugi-Chords → chord.lab（复用已转写好的 beat/downbeat/key）")
    p.add_argument("song_dir", type=Path, help="已转写的歌曲目录（含 beat.lab）")
    p.add_argument("audio", type=Path, help="喂给和弦模型的音频（转写用的同一份，别换成干声）")
    p.add_argument("--notation", choices=("symbol", "harte"), default="symbol",
                   help="symbol=Am7/G（默认，谱面给人读）；harte=A:min7/b7（mir_eval 口径，老 chord.lab 的写法）")
    p.add_argument("--out", type=Path, default=None, help="落盘路径；不给就只打 stdout")
    p.add_argument("--device", default="auto",
                   help="auto（默认；本机有可见的 GPU 就走卡，没有就用 CPU）/ cpu / cuda")
    p.add_argument("--model", default=os.environ.get("TSUMUGI_MODEL", "anime-song/Tsumugi-Chords"),
                   help="HuggingFace repo id 或本地模型目录（含 config.json）")
    args = p.parse_args()

    beats = [float(r[0]) for r in lab_rows(args.song_dir / "beat.lab")]
    downbeats = [float(r[0]) for r in lab_rows(args.song_dir / "downbeat.lab")]
    keys = [{"start": float(r[0]), "end": float(r[1]), "key": r[2].strip()} for r in lab_rows(args.song_dir / "key.lab") if len(r) >= 3]
    if len(beats) < 4:
        print(f"缺少可用的 beat.lab：{args.song_dir}（和弦模型要拍网格，至少 4 拍）", file=sys.stderr)
        return 2

    import soundfile as sf
    import torch

    duration = float(sf.info(str(args.audio)).duration)
    os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")  # 直连 huggingface.co 在这台机器上不通
    from tsumugi_chords import HeadChords

    t0 = time.time()
    device = None if args.device in ("auto", None) else args.device
    tracker = HeadChords.load(args.model, device=device)
    chords = tracker.transcribe(args.audio, {"duration": duration, "beats": beats, "downbeats": downbeats, "keys": keys})["chords"]
    elapsed = time.time() - t0

    peak = f" · 峰值显存 {torch.cuda.max_memory_allocated()/2**30:.2f}GiB" if str(tracker.device) != "cpu" else ""

    field = "symbol" if args.notation == "symbol" else "label"
    kept = [c for c in chords if c.label != "N"]
    text = "".join(f"{c.start:.6f}\t{c.end:.6f}\t{getattr(c, field)}\n" for c in kept)
    if args.out is not None:
        args.out.write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)
    print(f"和弦段 {len(kept)}（另有 {len(chords) - len(kept)} 段无词）· 写法 {args.notation} · "
          f"拍点 {len(beats)} 个 · 时长 {duration:.1f}s · {elapsed:.1f}s · 设备 {tracker.device}{peak}"
          + (f" · 写入 {args.out}" if args.out is not None else ""), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
