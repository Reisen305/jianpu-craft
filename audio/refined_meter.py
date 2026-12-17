#!/usr/bin/env python3
"""用 SheetSage2-Refined 的 **bar head** 给已有转写补「逐小节拍号」（并可顺手刷新拍网格）。

为什么需要它
------------
`beat.lab` 的「每小节拍数 / 分母」两列被模型写死成同一个值（实测 13 首全 4/4），
所以走 lab 路径时**中途变拍号无从得知** —— 这是文档里的 P1，也是 lab 路径最后一项实质退化。

SheetSage2-Refined 的 `heads/beat-v7u` 正好补这块：它直接在 SheetSage2 的 frozen encoder 上
出「拍 / 下拍 / 每一小节的拍号（含分母）」，README 里奇数拍曲子的 downbeat F 从 0.733 → 0.835。

顺带发现（2026-10-23 实测）：它的**小节网格比模型的稳得多**。琴之翼 151s：
我们 `downbeat.lab` 82 个下拍、间隔 1.3s/2.7s 混杂；head 给 52 个下拍、几乎全是 2.70s。
用它的网格重排后谱面从 72 小节变 50 小节、网格自检 0 个 error。

用法
----
先准备模型（约 2.8GB，只需一次）：

    pip install huggingface_hub
    python - <<'EOF'
    from huggingface_hub import snapshot_download
    snapshot_download("anime-song/SheetSage2-Refined",
                      allow_patterns=["config.json", "sheetsage2/model.safetensors",
                                      "heads/beat-v7u.safetensors"])
    EOF
    git clone --depth 1 https://github.com/anime-song/SheetSage2-Refined ~/sheetref/ss2ref

然后（三选一）：

    # 1) 已经跑过 head，直接把 JSON 转成 meter.lab
    python tools/audio/refined_meter.py --json beats.json --out <歌曲目录>

    # 2) 直接跑 head（需要上面的权重与仓库，默认用安装根下的 Refined 布局）
    python tools/audio/refined_meter.py --audio 曲子.mp3 --out <歌曲目录> \
        --model <AI>/models/audio/sheetsage2-refined/model \
        --pkg <AI>/models/audio/sheetsage2-refined/SheetSage2-Refined

    # 3) 顺手把拍网格也换成 head 的（谱面小节数会跟着变，谨慎）
    ... --out <歌曲目录> --refresh-grid

写出的文件：
    meter.lab      `小节起点  分子  分母`（每行一小节）—— 插件会自动读，用来出 @meter()
    beat.lab       （--refresh-grid）`时间 小节内第几拍 每小节拍数 分母`
    downbeat.lab   （--refresh-grid）每小节起点
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path


def load_head_json(path: str) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def run_head(audio: str, model: str, pkg: str, device: str = "cpu") -> dict:
    """跑 bar head。numba 只用于 viterbi 加速，这里用桩顶上（结果一致，纯 Python 慢一点）。"""
    import types
    fake = types.ModuleType("numba")
    fake.njit = lambda *a, **k: (a[0] if (a and callable(a[0])) else (lambda f: f))
    sys.modules.setdefault("numba", fake)
    sys.path.insert(0, str(Path(pkg).expanduser().resolve()))
    from sheetsage2_refined.beats import HeadBeats  # noqa: E402

    tracker = HeadBeats.load(str(Path(model).expanduser().resolve()), device=device)
    return tracker.track(audio)


def write_labs(result: dict, out_dir: Path, refresh_grid: bool) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    bars = result["bars"]
    beats = result["beats"]
    written = []

    meter = out_dir / "meter.lab"
    meter.write_text("\n".join(f"{b['start']:.6f}\t{int(b['beats'])}\t{int(b['unit'])}" for b in bars) + "\n",
                     encoding="utf-8")
    written.append(str(meter))

    if refresh_grid:
        edges = [b["start"] for b in bars] + [float("inf")]
        rows = []
        for t in beats:
            k = 0
            while k + 1 < len(edges) and t >= edges[k + 1] - 1e-6:
                k += 1
            k = min(k, len(bars) - 1)
            same = [x for x in beats if edges[k] - 1e-6 <= x < edges[k + 1] - 1e-6]
            idx = same.index(t) + 1 if t in same else 1
            b = bars[k]
            rows.append(f"{t:.6f}\t{idx}\t{int(b['beats'])}\t{int(b['unit'])}")
        (out_dir / "beat.lab").write_text("\n".join(rows) + "\n", encoding="utf-8")
        (out_dir / "downbeat.lab").write_text("\n".join(f"{b['start']:.6f}" for b in bars) + "\n",
                                              encoding="utf-8")
        written += [str(out_dir / "beat.lab"), str(out_dir / "downbeat.lab")]
    return written


def default_refined_paths() -> tuple[str, str]:
    """与启动器/服务端同一套运行时根；旧布局 ~/sheetref/{model,ss2ref} 自动兼容"""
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
        legacy = Path.home() / "sheetref" / "model"
        if (legacy / "config.json").is_file():
            model = legacy
    return str(pkg), str(model)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="用 Refined bar head 生成 meter.lab（可选刷新拍网格）")
    ap.add_argument("--json", help="已经跑好的 head 结果 JSON")
    ap.add_argument("--audio", help="音频；没给 --json 时现场跑 head")
    default_pkg, default_model = default_refined_paths()
    ap.add_argument("--model", default=default_model,
                    help="本地模型目录（含 config.json 与 heads/beat-v7u.safetensors）")
    ap.add_argument("--pkg", default=default_pkg,
                    help="SheetSage2-Refined 仓库路径")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--out", required=True, help="输出目录（通常是歌曲目录）")
    ap.add_argument("--refresh-grid", action="store_true",
                    help="同时用 head 的拍/下拍覆盖 beat.lab / downbeat.lab（会改变谱面小节数）")
    ap.add_argument("--dry-run", action="store_true", help="只打印摘要，不写文件")
    args = ap.parse_args(argv)

    if args.json:
        result = load_head_json(args.json)
    elif args.audio:
        result = run_head(args.audio, args.model, args.pkg, args.device)
    else:
        raise SystemExit("需要 --json 或 --audio")

    bars = result["bars"]
    from collections import Counter
    meters = Counter(b["meter"] for b in bars)
    print(f"小节 {len(bars)}  拍点 {len(result['beats'])}  下拍 {len(result['downbeats'])}")
    print(f"拍号分布: {dict(meters)}")
    if len(meters) > 1:
        prev = None
        for b in bars:
            if b["meter"] != prev:
                print(f"  {b['start']:8.2f}s → {b['meter']}")
                prev = b["meter"]

    if args.dry_run:
        print("（--dry-run，未写文件）")
        return 0
    for f in write_labs(result, Path(args.out), args.refresh_grid):
        print(f"  写出 {f}")
    if not args.refresh_grid:
        print("  提示：meter.lab 只影响 **lab 路径**（有 score.abc 的曲子默认走 ABC，不会读它）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
