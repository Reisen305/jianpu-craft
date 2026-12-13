#!/usr/bin/env python3
"""实测「分离模型能不能把同时发声的同类声源拆开」。

问题背景
--------
「两个歌手同时唱」「两台钢琴同时弹」这类**同类声源重叠**，分离模型（Demucs / Spleeter /
UVR …）到底能不能拆成两路输出？文档通常只写「输出 4 stems: drums/bass/other/vocals」，
不说这个。这个工具用**受控实验**直接量出来：

  1. 取两段**已知内容**的音频 A、B（最好是同类的：两条人声 / 两段钢琴）；
  2. 按时间对齐、叠加成混合 M = a·A + b·B（同时发声，已知真值）；
  3. 跑分离模型，得到它给的那几个 stem；
  4. 逐个 stem 与 A、B 做归一化相关 → 看 A 和 B 落在了哪里。

判读
----
* 某个 stem 同时与 A、B 高度相关 → **两个源都在这一路里，没被拆开**；
* 存在「只与 A 相关」和「只与 B 相关」的两个 stem → 拆开了（目前没有任何现成分离模型这样）。

注意（踩过的坑，务必检查）
--------------------------
**先确认 A、B 本身有内容**（rms 太小说明你截到了无人声/安静的片段）。
第一次做这个实验时截了两段无人声的前奏，分离出来的 `vocals.wav` 只有 rms 0.0003，
结果全是噪声放大后的假相关 —— 表里 rms 列就是用来防这个的。

用法
----
  # 1) 只看两个 stem 归属（已有分离结果）
  python tools/audio/stem_attribution.py --a A.wav --b B.wav \
      --stems <demucs 输出目录>/htdemucs/<曲子名>

  # 2) 连分离一起跑（需要装了 demucs）
  python tools/audio/stem_attribution.py --a A.wav --b B.wav \
      --separate --model htdemucs_6s

  # 想自己造「同时发声」的素材（截取 + 叠加）：
  python tools/audio/stem_attribution.py --extract A.mp3:20,18 --extract B.mp3:20,18 \
      --separate --model htdemucs
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

# 只让「有能量」的 stem 参与判读：rms 低于这个值的 stem 视为静音，相关系数没有意义
RMS_FLOOR = 0.004


def load_mono(path: str) -> tuple[np.ndarray, int]:
    import torchaudio
    x, sr = torchaudio.load(str(path))
    if x.shape[0] > 1:
        x = x.mean(dim=0, keepdim=True)
    return x.squeeze(0).numpy(), int(sr)


def save_mono(path: str, x: np.ndarray, sr: int) -> None:
    import torch
    import torchaudio
    torchaudio.save(str(path), torch.from_numpy(x).unsqueeze(0), sr, bits_per_sample=16)


def extract(src: str, start: float, dur: float, dst: str) -> None:
    import torchaudio
    info = torchaudio.info(src)
    sr = info.sample_rate
    w, sr = torchaudio.load(src, frame_offset=int(start * sr), num_frames=int(dur * sr))
    if w.shape[0] > 1:
        w = w.mean(dim=0, keepdim=True)
    torchaudio.save(dst, w, sr, bits_per_sample=16)


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x ** 2))) if len(x) else 0.0


def corr(a: np.ndarray, b: np.ndarray) -> float:
    n = min(len(a), len(b))
    if n == 0:
        return 0.0
    a, b = a[:n], b[:n]
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na < 1e-9 or nb < 1e-9:
        return 0.0
    return float(np.dot(a, b) / (na * nb))


def separate(mix_path: str, model: str, out_root: str, device: str = "cpu") -> Path:
    cmd = [sys.executable, "-m", "demucs", "-n", model, "-d", device, "-j", "1", "-o", out_root, mix_path]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    stem_dir = Path(out_root) / model / Path(mix_path).stem
    if not stem_dir.is_dir():
        raise SystemExit(f"分离失败：找不到 {stem_dir}")
    return stem_dir


def report(a: np.ndarray, b: np.ndarray, stem_dir: Path) -> list[dict]:
    rows = []
    for stem in sorted(stem_dir.glob("*.wav")):
        s, _ = load_mono(str(stem))
        rows.append(dict(
            stem=stem.stem,
            rms=round(rms(s), 4),
            corr_a=round(corr(s, a), 3),
            corr_b=round(corr(s, b), 3),
            files=[str(p) for p in sorted(stem_dir.glob("*.wav"))],
        ))
    return rows


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="实测分离模型能否拆开同时发声的同类声源")
    ap.add_argument("--a", help="源 A 的音频（或 --extract A.mp3:起始秒,时长）")
    ap.add_argument("--b", help="源 B 的音频")
    ap.add_argument("--extract", action="append", default=[],
                    metavar="FILE:START,DUR", help="先从长音频里截一段（可给两次，对应 A 和 B）")
    ap.add_argument("--stems", help="已有的分离结果目录（含 drums/bass/other/vocals… wav）")
    ap.add_argument("--separate", action="store_true", help="跑一次 demucs（需要已安装）")
    ap.add_argument("--model", default="htdemucs", help="htdemucs / htdemucs_6s / mdx / …")
    ap.add_argument("--gain", type=float, default=0.6, help="叠加时每个源的增益")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    tmp = tempfile.mkdtemp(prefix="stem-attr-")
    if args.extract:
        if len(args.extract) != 2:
            raise SystemExit("--extract 要给两次（A 和 B），或者直接给 --a/--b")
        made = []
        for i, spec in enumerate(args.extract):
            try:
                src, rest = spec.rsplit(":", 1)
                start, dur = (float(v) for v in rest.split(","))
            except ValueError:
                raise SystemExit(f"--extract 格式应为 FILE:START,DUR，收到 {spec!r}")
            dst = f"{tmp}/{chr(65+i)}.wav"
            extract(src, start, dur, dst)
            made.append(dst)
        args.a, args.b = made
    if not args.a or not args.b:
        raise SystemExit("需要 --a 和 --b（或用两次 --extract）")

    A, sr = load_mono(args.a)
    B, srb = load_mono(args.b)
    n = min(len(A), len(B))
    A, B = A[:n], B[:n]
    # 归一化后再叠加，免得一个源压倒另一个
    A = A / max(np.abs(A).max(), 1e-9)
    B = B / max(np.abs(B).max(), 1e-9)
    print(f"源 A: {args.a}  rms={rms(A):.3f}  秒数={n/sr:.1f}")
    print(f"源 B: {args.b}  rms={rms(B):.3f}  秒数={n/srb:.1f}")
    if rms(A) < RMS_FLOOR or rms(B) < RMS_FLOOR:
        print("⚠️  有一个源几乎是静音 —— 先换一段有内容的音频，否则结果没有意义")

    stem_dir = Path(args.stems) if args.stems else None
    if args.separate or stem_dir is None:
        mix = f"{tmp}/mix.wav"
        save_mono(mix, np.clip(args.gain * A + args.gain * B, -1, 1), sr)
        print(f"混合 → {mix}（{args.gain}·A + {args.gain}·B，同时发声）")
        stem_dir = separate(mix, args.model, f"{tmp}/out")
        print(f"分离模型 {args.model} 的输出目录：{stem_dir}")
        print(f"输出 stem：{[p.stem for p in sorted(stem_dir.glob('*.wav'))]}")

    rows = report(A, B, stem_dir)
    print()
    print(f"{'stem':10s}{'rms':>8}{'与A相关':>10}{'与B相关':>10}   判读")
    claims = []
    for r in rows:
        if r["rms"] < RMS_FLOOR:
            verdict = "（静音，相关无意义）"
            claims.append((r["stem"], verdict))
        elif r["corr_a"] > 0.3 and r["corr_b"] > 0.3:
            verdict = "A 和 B 都在这一路 → 没拆开"
            claims.append((r["stem"], verdict))
        elif r["corr_a"] > 0.3:
            verdict = "只有 A"
            claims.append((r["stem"], verdict))
        elif r["corr_b"] > 0.3:
            verdict = "只有 B"
            claims.append((r["stem"], verdict))
        else:
            verdict = "两者都不明显"
            claims.append((r["stem"], verdict))
        print(f"{r['stem']:10s}{r['rms']:8.3f}{r['corr_a']:+10.3f}{r['corr_b']:+10.3f}   {verdict}")

    split = any("只有 A" == v for _, v in claims) and any("只有 B" == v for _, v in claims)
    print()
    print("结论：" + ("找到只含 A 和只含 B 的两路 → 这个模型把同类声源拆开了"
                    if split else
                    "没有任何两路分别只含 A / 只含 B → 这个模型**没有**把同时发声的同类声源拆开"))
    if args.json:
        print(json.dumps(dict(sources=dict(a=args.a, b=args.b), model=args.model,
                              stems=rows, split=split), ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
