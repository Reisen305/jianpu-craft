#!/usr/bin/env python3
"""Run SheetSage2-Refined sections + keys with one shared encoder pass.

This is a jianpu-craft integration wrapper around SheetSage2-Refined 0.5.2.
``HeadSections.frames`` is computed once (including the chord head) and passed
unchanged to ``HeadSections.sections`` and ``HeadKeys.keys``.  Output schemas,
file names, model-side decoding options, and independent output creation match
upstream; callers should provide independent fallback if either output is not
written.

Typical use:
    python audio/shared_sections_keys.py song.mp3 \
      --model ~/sheetref/model2 --device auto \
      --sections-out-dir outputs/sections --keys-out-dir outputs/keys
"""
from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

import torch

from sheetsage2_refined.keys import HeadKeys
from sheetsage2_refined.pipeline import DEFAULT_MODEL
from sheetsage2_refined.sections import HeadSections
from sheetsage2_refined.transcribe import load_waveform


def write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def shared_device(name: str | None) -> str:
    value = (name or "auto").strip()
    if value in ("", "auto"):
        return "cuda" if torch.cuda.is_available() else "cpu"
    if value == "cpu":
        return "cpu"
    if value.startswith("cuda"):
        return value
    raise ValueError(f"unsupported device {value!r}; use auto/cpu/cuda/cuda:N")


def run_one(
    audio: Path,
    model: str,
    device: str,
    sections_out_dir: Path,
    keys_out_dir: Path,
) -> None:
    """Compute shared frames once and emit both upstream-compatible JSON files."""
    started = time.perf_counter()
    audio = audio.expanduser().resolve()
    keys_tracker = HeadKeys.load(model, device)
    section_original = HeadSections.load(model, device)
    sections_tracker = HeadSections(
        keys_tracker.heads.beats,
        keys_tracker.heads.melody,
        section_original.model,
        section_original.priors,
        torch.device(device),
        **section_original.decoding,
    )
    del section_original

    sample_rate = keys_tracker.heads.beats.encoder.config.sample_rate
    wave = load_waveform(audio, sample_rate)
    duration = len(wave) / sample_rate

    frames_started = time.perf_counter()
    frames = keys_tracker.heads.frames(wave, keys_tracker.chord)
    frames_done = time.perf_counter()

    # Sections output is written first, independently of key output, matching
    # upstream's per-head failure/fallback behavior at the caller.
    sections_result = sections_tracker.sections(frames)
    sections_done = time.perf_counter()
    sections_path = sections_out_dir / f"{audio.stem}.sections.json"
    write_json(
        sections_path,
        {"audio": str(audio), "duration": duration, **sections_result},
    )

    keys_result = keys_tracker.keys(frames)
    keys_done = time.perf_counter()
    keys_path = keys_out_dir / f"{audio.stem}.keys.json"
    write_json(keys_path, {"audio": str(audio), "duration": duration, **keys_result})

    print(
        f"{audio.name}: sections + keys shared encoder; "
        f"frames={frames_done - frames_started:.3f}s "
        f"sections={sections_done - frames_done:.3f}s "
        f"keys={keys_done - sections_done:.3f}s "
        f"total={time.perf_counter() - started:.3f}s -> {sections_path} {keys_path}",
        flush=True,
    )


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("audio", type=Path, nargs="+")
    p.add_argument("--model", default=os.environ.get("REFINED_MODEL") or DEFAULT_MODEL,
                   help="model folder or Hugging Face repo id")
    p.add_argument("--device", default="auto", help="auto / cpu / cuda / cuda:N")
    p.add_argument("--memory-fraction", type=float, default=0.9,
                   help="cap on this process's share of GPU memory (GPU only)")
    p.add_argument("--disable-cudnn", action="store_true",
                   help="disable MIOpen/CUDNN for fragile GPU setups; not output-preserving on Linux")
    p.add_argument("--sections-out-dir", type=Path, required=True)
    p.add_argument("--keys-out-dir", type=Path, required=True)
    args = p.parse_args()

    if args.disable_cudnn:
        torch.backends.cudnn.enabled = False
    device = shared_device(args.device)
    if device.startswith("cuda"):
        if not torch.cuda.is_available():
            raise SystemExit("CUDA/ROCm requested but torch.cuda.is_available() is false")
        torch.cuda.set_per_process_memory_fraction(args.memory_fraction, torch.device(device).index or 0)

    sections_out_dir = args.sections_out_dir.expanduser().resolve()
    keys_out_dir = args.keys_out_dir.expanduser().resolve()
    for audio in args.audio:
        audio = audio.expanduser().resolve()
        if not audio.is_file():
            raise SystemExit(f"audio not found: {audio}")
        run_one(audio, args.model, device, sections_out_dir, keys_out_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
