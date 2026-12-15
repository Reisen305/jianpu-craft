#!/usr/bin/env python3
"""Run SheetSage2-Refined's CLI with an optional query-chunked SDPA patch.

On RDNA2 (gfx1031) PyTorch has no Flash/Memory-Efficient SDPA kernel, so MATH
materialises the full ``[B, H, T, T]`` attention score tensor.  At the default
300 s window (T=7500) that alone is several GiB and OOMs a 12 GiB card.  Chunking
only the query dimension (K/V kept whole) is mathematically identical per query
row: no approximation, no change to rotary/scale/order.

``REFINED_SDPA_CHUNK`` overrides the chunk size: an explicit value (including
``0`` to force off) always wins, e.g. ``128``.  When the variable is unset or
empty, ``_resolve_sdpa_chunk`` auto-detects the backend: the workaround is
enabled only on a ROCm/AMD GPU leg (gfx1031 has no Flash/Efficient SDPA kernel,
so MATH materialises the O(T^2) attention scores); NVIDIA/CUDA keeps its
flash/efficient path and CPU legs stay on the original forward.  CPU tensors and
windows shorter than the chunk also use the original path inside the patched
forward.  Event-level output equality is not guaranteed on every backend/song
(see the 2026-12-07 Natsu/ROCm10.4 test: 461->462 events), so the auto default is
limited to the backend that needs the memory workaround; the whole GPU path
remains opt-in via the launcher / ``REFINED_DEVICE``.

``REFINED_OCTAVE_GUARD`` adds an optional post-run check (default off): after a
successful transcription, ``audio/octave_guard.py`` re-checks the melody octave
against a demucs stem and writes ``<json>.octave_guard.json``.  Song length must
clear ``REFINED_OCTAVE_GUARD_MIN_DUR`` (default 300s).  Values: unset/``0`` off,
``warn``/``1`` report only, ``strict``/``2`` exit 6 when a long segment drifts a
whole octave.  It never rewrites the product — the 2026-12-11 window A/B showed
the drift is unpredictable from hop/prefix and not repairable by post-correction.
"""
from __future__ import annotations

import os
import runpy
import sys
from pathlib import Path


def _install(chunk: int) -> None:
    import torch
    import torch.nn.functional as F

    from sheetsage2_refined import encoder as enc

    original = enc.RotarySelfAttention.forward
    rotate_half = enc.rotate_half

    def forward(self, x, rotary):
        if not x.is_cuda or chunk <= 0 or x.shape[1] <= chunk:
            return original(self, x, rotary)
        batch, frames, width = x.shape
        shape = (batch, frames, self.heads, width // self.heads)
        cos, sin = rotary
        q = self.q(x).reshape(shape)
        q = q * cos + rotate_half(q) * sin
        k = self.k(x).reshape(shape)
        k = k * cos + rotate_half(k) * sin
        v = self.v(x).reshape(shape)
        kt, vt = k.transpose(1, 2), v.transpose(1, 2)
        outs = [
            F.scaled_dot_product_attention(q[:, i : i + chunk].transpose(1, 2), kt, vt)
            for i in range(0, frames, chunk)
        ]
        y = torch.cat(outs, dim=-2)
        return self.out(y.transpose(1, 2).reshape(batch, frames, width))

    enc.RotarySelfAttention.forward = forward


def _requested_device(argv: list[str]) -> str:
    """Return the --device value passed to the Refined CLI, or '' if absent."""
    try:
        i = argv.index("--device")
    except ValueError:
        return ""
    return argv[i + 1].strip() if i + 1 < len(argv) else ""


def _gpu_wanted(device: str) -> bool:
    """True when the requested device is a GPU leg (auto/cuda/cuda:N), not cpu."""
    return bool(device) and device.lower() != "cpu"


def _rocm_gpu_available() -> tuple[bool, bool, str]:
    """Probe the active torch build.

    Returns ``(is_rocm, cuda_available, detail)``.  ROCm wheels set
    ``torch.version.hip`` and alias the ROCm runtime to ``torch.cuda``; NVIDIA
    CUDA wheels leave ``hip`` unset and set ``torch.version.cuda``.  torch is
    imported lazily so the pure decision logic stays testable without a GPU.
    """
    try:
        import torch
    except Exception as exc:  # pragma: no cover - torch is a real runtime dep
        return False, False, f"torch import failed: {exc}"
    try:
        cuda_ok = bool(torch.cuda.is_available())
    except Exception:
        cuda_ok = False
    version = getattr(torch, "__version__", "") or ""
    hip = getattr(getattr(torch, "version", None), "hip", None)
    is_rocm = bool(hip) or "rocm" in version.lower()
    name = ""
    if cuda_ok:
        try:
            name = torch.cuda.get_device_name(0)
        except Exception:
            name = ""
    detail = f"torch={version}, hip={hip or '-'}, device={name or '-'}"
    return is_rocm, cuda_ok, detail


def _resolve_sdpa_chunk(argv: list[str], env, probe=_rocm_gpu_available) -> tuple[int, str]:
    """Decide the SDPA query-chunk size for this process.

    An explicit ``REFINED_SDPA_CHUNK`` (including ``0``) always wins.  When it is
    unset/empty, auto-enable the gfx1031/ROCm MATH-backend workaround only on an
    actual ROCm GPU leg; NVIDIA/CUDA, CPU legs and unavailable accelerators keep
    the original SDPA path.  Returns ``(chunk, reason)``.
    """
    raw = env.get("REFINED_SDPA_CHUNK")
    if raw is not None and str(raw).strip() != "":
        text = str(raw).strip()
        try:
            chunk = int(text)
        except ValueError:
            chunk = 0
        return chunk, f"explicit REFINED_SDPA_CHUNK={text}"

    device = _requested_device(argv)
    if not _gpu_wanted(device):
        return 0, f"auto: device={device or 'default'} is not a GPU leg; original SDPA path"

    is_rocm, cuda_ok, detail = probe()
    if is_rocm and cuda_ok:
        return (
            128,
            f"auto: ROCm/AMD GPU leg on {detail}; gfx1031 has no flash/efficient SDPA "
            "kernel, chunk query to bound MATH O(T^2) attention scratch",
        )
    if cuda_ok and not is_rocm:
        return (
            0,
            f"auto: NVIDIA/CUDA GPU on {detail}; flash/efficient SDPA handles long "
            "windows, chunk not forced (set REFINED_SDPA_CHUNK to override)",
        )
    if is_rocm and not cuda_ok:
        return 0, f"auto: ROCm build but no usable accelerator on device={device} ({detail}); original path"
    return 0, f"auto: GPU requested on device={device} but no usable accelerator ({detail}); original/CPU path"


def _first_positional(argv: list[str]) -> str:
    """Refined CLI 的音频是唯一的位置参数（其余都是 --flag / --flag 值）。"""
    skip = False
    for a in argv:
        if skip:
            skip = False
            continue
        if a.startswith("--"):
            skip = True
            continue
        return a
    return ""


def _run_octave_guard(argv: list[str], json_path, duration: float, guard_mode: str) -> int:
    """调 ``octave_guard.py`` 复核整段整八度（只报警，不改产物）。

    返回 0（干净 / 只是告警）或 6（``strict`` 模式下命中长段漂移）。
    """
    import subprocess

    audio = _first_positional(argv)
    if not audio:
        print("[refined] octave guard 跳过：argv 里找不到音频路径", file=sys.stderr, flush=True)
        return 0
    device = _requested_device(argv) or "cpu"
    if _gpu_wanted(device):
        is_rocm, cuda_ok, _ = _rocm_gpu_available()
        device = "cuda" if cuda_ok else "cpu"
    cmd = [
        sys.executable,
        str(Path(__file__).resolve().with_name("octave_guard.py")),
        "--json", str(json_path),
        "--audio", str(audio),
        "--device", device,
    ]
    if guard_mode == "strict":
        cmd.append("--strict")
    print(f"[refined] octave guard：{Path(json_path).name}（{duration:.0f}s，device={device}）",
          file=sys.stderr, flush=True)
    r = subprocess.run(cmd)
    if r.returncode == 6:
        print("[refined] ⚠ octave guard 判定该产物旋律整段跑偏（见上方报告），不要直接用",
              file=sys.stderr, flush=True)
    return 6 if r.returncode == 6 else 0


def main() -> int:
    import time

    from hf_cache import maybe_offline

    argv = sys.argv[1:]
    started = time.time()
    model = argv[argv.index("--model") + 1] if "--model" in argv and argv.index("--model") + 1 < len(argv) else None
    maybe_offline(model)
    chunk, why = _resolve_sdpa_chunk(argv, os.environ)
    if (os.environ.get("REFINED_DISABLE_CUDNN") or "").strip() not in ("", "0"):
        import torch

        torch.backends.cudnn.enabled = False
        print("[refined] cudnn/MIOpen disabled", file=sys.stderr, flush=True)
    if chunk > 0:
        _install(chunk)
        print(f"[refined] query-chunked SDPA: chunk={chunk} ({why})", file=sys.stderr, flush=True)
    else:
        print(f"[refined] SDPA chunk off ({why})", file=sys.stderr, flush=True)
    sys.argv = ["sheetsage2_refined", *sys.argv[1:]]
    rc = 0
    try:
        runpy.run_module("sheetsage2_refined", run_name="__main__")
    except SystemExit as exc:  # 厂商 CLI 跑完就是 SystemExit
        rc = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
    guard_rc = _maybe_guard(argv, started, rc, os.environ)
    return guard_rc or rc


def _maybe_guard(argv: list[str], started: float, rc: int, env) -> int:
    """``REFINED_OCTAVE_GUARD`` 开着时，转写成功后复核产物的整段八度。

    取值：未设 / 空 / ``0`` → 关（默认，行为与之前完全一致）；``warn`` / ``1`` →
    只告警；``strict`` → 命中长段漂移时退出码 6。短于
    ``REFINED_OCTAVE_GUARD_MIN_DUR``（默认 300s）的曲子不跑（分离 stem 比转写还贵）。
    """
    raw = (env.get("REFINED_OCTAVE_GUARD") or "").strip().lower()
    if raw in ("", "0", "off", "no", "false"):
        return 0
    mode = "strict" if raw in ("strict", "2") else "warn"
    if rc != 0:
        print(f"[refined] octave guard 跳过：转写本身失败（rc={rc}）", file=sys.stderr, flush=True)
        return 0
    try:
        min_dur = float((env.get("REFINED_OCTAVE_GUARD_MIN_DUR") or "300").strip() or 300)
    except ValueError:
        min_dur = 300.0
    out_dir = ""
    if "--out-dir" in argv:
        i = argv.index("--out-dir")
        out_dir = argv[i + 1] if i + 1 < len(argv) else ""
    if not out_dir or not Path(out_dir).is_dir():
        print("[refined] octave guard 跳过：argv 里找不到 --out-dir", file=sys.stderr, flush=True)
        return 0
    import json

    produced = sorted(
        (p for p in Path(out_dir).glob("*.json")
         if not p.name.endswith(".octave_guard.json") and p.stat().st_mtime >= started - 2),
        key=lambda p: p.stat().st_mtime,
    )
    if not produced:
        print("[refined] octave guard 跳过：输出目录里没有新 json", file=sys.stderr, flush=True)
        return 0
    json_path = produced[-1]
    try:
        duration = float(json.loads(json_path.read_text(encoding="utf-8")).get("duration") or 0.0)
    except Exception:
        duration = 0.0
    if duration and duration < min_dur:
        print(f"[refined] octave guard 跳过：{duration:.0f}s < {min_dur:.0f}s（短曲不做分离复核）",
              file=sys.stderr, flush=True)
        return 0
    return _run_octave_guard(argv, json_path, duration, mode)


if __name__ == "__main__":
    raise SystemExit(main())
