"""跑 SheetSage2-Refined 的辅助模型（sections / keys / beats），Windows 上优先用 ROCm GPU。

为什么单独一个入口，而不是直接 `python -m sheetsage2_refined.keys`：

1. Windows 的 MIOpen 只有在装了 MSVC C++ 工具链时才能 JIT 编译 kernel；没装时 GRU 和部分卷积
   直接报 `miopenStatusUnknownError`（`type_traits` 头文件找不到）。所以 GPU 这趟先把
   `torch.backends.cudnn.enabled = False`，让 RNN/卷积走 PyTorch 原生 kernel，实测
   sections 143s→27s、keys 58s→19s、beats 48s→26s（258s 音频，RX 6750 GRE / ROCm 7.15 nightly）。
2. gfx1031 在长音频上 full attention 很吃显存，`--memory-fraction` 默认 0.9 才能过 258s；
   真 OOM 时自动用同一个解释器退回 cpu 再跑一遍，产物位置不变。
3. `beats` 只写 `--out-dir`，sections/keys 按模块自己的 outputs/ 布局写，本入口不改这些约定。
"""
import argparse
import os
import runpy
import subprocess
import sys
from pathlib import Path

import torch


def run_module(mod: str, argv: list[str]) -> int:
    old = sys.argv[:]
    sys.argv[:] = argv
    try:
        runpy.run_module(mod, run_name="__main__")
        return 0
    except SystemExit as e:
        return int(e.code or 0)
    except BaseException as e:  # OOM 在部分 torch 构建里不是 Exception 子类，别漏
        print(f"[aux] {mod} 失败：{type(e).__name__}: {e}", file=sys.stderr)
        return 1
    finally:
        sys.argv[:] = old


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("which", choices=["sections", "keys", "beats", "shared-sections-keys"])
    ap.add_argument("audio")
    ap.add_argument("--model", required=True)
    ap.add_argument("--device", default="cuda")
    ap.add_argument("--memory-fraction", type=float, default=0.9)
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--out-dir")
    ap.add_argument("--sections-out-dir")
    ap.add_argument("--keys-out-dir")
    ap.add_argument("--disable-cudnn", action="store_true")
    ap.add_argument("--no-fallback", action="store_true")
    ap.add_argument("--cpu-python", help="退回 cpu 时用的解释器（默认就是当前这个；Windows 上应给 CPU venv，"
                                        "ROCm 轮的 torch 在 CPU 上没 MKL，跑起来比 CPU venv 慢一个数量级）")
    a = ap.parse_args()

    from hf_cache import maybe_offline

    maybe_offline(a.model)

    def argv_for(device: str) -> list[str]:
        argv = [f"sheetsage2_refined.{a.which}", a.audio, "--model", a.model, "--device", device]
        if device != "cpu":
            argv += ["--memory-fraction", str(a.memory_fraction)]
        if a.threads:
            argv += ["--threads", str(a.threads)]
        if a.out_dir and a.which == "beats":
            argv += ["--out-dir", a.out_dir]
        return argv

    if a.which == "shared-sections-keys":
        shared_script = str(Path(__file__).with_name("shared_sections_keys.py"))

        def shared_cmd(device: str) -> list[str]:
            cmd = [
                sys.executable,
                shared_script,
                a.audio,
                "--model",
                a.model,
                "--device",
                device,
                "--memory-fraction",
                str(a.memory_fraction),
                "--disable-cudnn",
            ]
            if a.sections_out_dir:
                cmd += ["--sections-out-dir", a.sections_out_dir]
            if a.keys_out_dir:
                cmd += ["--keys-out-dir", a.keys_out_dir]
            return cmd

        if a.device == "cpu":
            return subprocess.call(shared_cmd("cpu"), cwd=os.getcwd())

        if not torch.cuda.is_available():
            print("[aux] 这台机器 torch 看不到 GPU，直接走 cpu", file=sys.stderr)
            return subprocess.call(shared_cmd("cpu"), cwd=os.getcwd())

        torch.backends.cudnn.enabled = False
        os.environ.setdefault("PYTORCH_ALLOC_CONF", "expandable_segments:True")
        rc = subprocess.call(shared_cmd(a.device), cwd=os.getcwd())
        if rc == 0 or a.no_fallback:
            return rc
        print(f"[aux] shared-sections-keys 在 {a.device} 上没跑成（rc={rc}），换个干净进程退回 cpu 再试",
              file=sys.stderr)
        retry = [a.cpu_python or sys.executable, str(__file__), a.which, a.audio, "--model", a.model,
                 "--device", "cpu", "--no-fallback", "--memory-fraction", str(a.memory_fraction), "--disable-cudnn"]
        if a.sections_out_dir:
            retry += ["--sections-out-dir", a.sections_out_dir]
        if a.keys_out_dir:
            retry += ["--keys-out-dir", a.keys_out_dir]
        return subprocess.call(retry, cwd=os.getcwd())

    if a.device == "cpu":
        return run_module(f"sheetsage2_refined.{a.which}", argv_for("cpu"))

    if not torch.cuda.is_available():
        print("[aux] 这台机器 torch 看不到 GPU，直接走 cpu", file=sys.stderr)
        return run_module(f"sheetsage2_refined.{a.which}", argv_for("cpu"))

    torch.backends.cudnn.enabled = False  # MIOpen 在无 MSVC 的 Windows 上不可用
    os.environ.setdefault("PYTORCH_ALLOC_CONF", "expandable_segments:True")
    rc = run_module(f"sheetsage2_refined.{a.which}", argv_for(a.device))
    if rc == 0 or a.no_fallback:
        return rc
    print(f"[aux] {a.which} 在 {a.device} 上没跑成（rc={rc}），换个干净进程退回 cpu 再试", file=sys.stderr)
    cmd = [a.cpu_python or sys.executable, str(__file__), a.which, a.audio, "--model", a.model,
           "--device", "cpu", "--no-fallback"]
    if a.out_dir and a.which == "beats":
        cmd += ["--out-dir", a.out_dir]
    if a.threads:
        cmd += ["--threads", str(a.threads)]
    return subprocess.call(cmd, cwd=os.getcwd())


if __name__ == "__main__":
    raise SystemExit(main())
