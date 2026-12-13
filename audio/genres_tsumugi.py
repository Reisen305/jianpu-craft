#!/usr/bin/env python3
"""Tsumugi-Genres 的题材标签 → 歌曲目录的 `genres.json`。

为什么要单独一步
----------------
Tsumugi-Genres 是同一作者接在 SheetSage2-Refined **冻结编码器**上的 137 路流派头
（6 个约 3.4MB 的小头），每首歌每个流派各出一个 0–1 分数，所以一首歌可以同时是
`funk + soul + disco`，不是单选分类。它和转写共用编码器，但上游 CLI 不暴露
「复用已算好的 windows」，这里只做一次编码器前向（CPU 约 0.1× 实时，比整首转写轻得多），
再把结果收进我们自己的 JSON——谱面/网页只读这一份，不再碰模型。

调用方式
--------
    python audio/genres_tsumugi.py 曲子.mp3 --out <歌曲目录>
    python audio/genres_tsumugi.py 曲子.mp3 --out /tmp/genres.json --device cpu

`--out` 给目录就写 `<目录>/genres.json`；给 `.json` 文件就写那个文件；不给只打 stdout。
`--device auto`（默认）由上游自己选：torch 报 CUDA/ROCm 可用就用卡，否则 CPU。
权重默认走全局 HF 缓存（经 `HF_ENDPOINT`，默认 hf-mirror）；首次约 20MB+编码器。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path


def main() -> int:
    p = argparse.ArgumentParser(
        description="Tsumugi-Genres → genres.json（整首歌的 137 路流派分数）")
    p.add_argument("audio", type=Path, help="要识别题材的音频（用什么转写就喂什么）")
    p.add_argument("--out", type=Path, default=None,
                   help="输出目录（写 genres.json）或 .json 文件；不给只打 stdout")
    p.add_argument("--top", type=int, default=10, help="stdout 打前几名（默认 10）")
    p.add_argument("--model", default=os.environ.get("TSUMUGI_GENRES_MODEL", "anime-song/Tsumugi-Genres"),
                   help="HuggingFace repo id 或本地模型目录（含 config.json）")
    p.add_argument("--revision", default=None, help="HuggingFace 分支 / tag / commit")
    p.add_argument("--encoder-model", default=os.environ.get("TSUMUGI_GENRES_ENCODER") or None,
                   help="编码器所在的 SheetSage2-Refined 目录或 repo（默认读模型 config.json 里写的）")
    p.add_argument("--device", default=os.environ.get("TSUMUGI_GENRES_DEVICE", "auto"),
                   help="auto（默认；有 CUDA/ROCm 就走卡）/ cpu / cuda[:N]")
    p.add_argument("--memory-fraction", type=float, default=0.6,
                   help="显存占用上限（device 是 cuda 时生效，默认 0.6）")
    args = p.parse_args()

    if not args.audio.is_file():
        print(f"找不到音频：{args.audio}", file=sys.stderr)
        return 2

    # 直连 huggingface.co 在本项目常用网络下会 502/超时；外部显式设了就以外部为准
    os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

    import soundfile as sf
    import torch

    try:
        duration = float(sf.info(str(args.audio)).duration)
    except Exception:
        duration = None

    device = None if args.device in ("", "auto", None) else args.device
    if str(device).startswith("cuda"):
        try:
            torch.cuda.set_per_process_memory_fraction(
                args.memory_fraction, torch.device(device).index or 0)
        except Exception:
            pass

    from tsumugi_genres import HeadGenres

    t0 = time.time()
    model = HeadGenres.load(args.model, device=device, revision=args.revision,
                            encoder_model=args.encoder_model)
    genres = model.predict(args.audio)
    elapsed = time.time() - t0

    payload = {
        "source": "Tsumugi-Genres",
        "model": args.model,
        "audio": args.audio.name,
        "duration_seconds": round(duration, 6) if duration is not None else None,
        "genres": [{"id": int(g["id"]), "name": str(g["name"]),
                    "score": round(float(g["score"]), 6)} for g in genres],
    }

    if args.out is not None:
        dest = args.out
        if dest.suffix.lower() != ".json":
            dest = dest / "genres.json"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    else:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False, indent=1) + "\n")

    for g in genres[: max(0, args.top)]:
        print(f"{g['score']:.3f}\t{g['name']}")
    peak = (f" · 峰值显存 {torch.cuda.max_memory_allocated() / 2**30:.2f}GiB"
            if str(model.device) != "cpu" else "")
    dur_txt = f"{duration:.1f}s" if duration is not None else "时长未知"
    print(f"题材 {len(genres)} 路 · 时长 {dur_txt} · {elapsed:.1f}s · 设备 {model.device}{peak}"
          + (f" · 写入 {args.out}" if args.out is not None else ""), file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
