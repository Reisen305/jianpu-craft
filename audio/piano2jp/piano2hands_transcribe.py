"""纯钢琴双手谱单任务驱动：结构标签 → Transkun V2 → PM2S → 双手简谱。

网页“纯钢琴双手谱”选项只入队这一个任务：先让 SheetSage2-Refined 只产出结构标签
（``--no-jianpu``，不排默认单旋律谱），再用 Transkun V2 + PM2S 与结构先验生成两份
谱组和 PNG/SVG 预览：
- ``固定调简谱·钢琴双手``：无速度曲线，固定基准速度，排在前面；
- ``固定调简谱·钢琴双手·速度曲线``：加 ``@tempoCurve`` 按实际演奏速度回放。

量化后的 ``score.mid`` 直接用于排 ``.jp``（不经过 MuseScore 导入，避免 6/8 等
拍号下位置错位）。调试时可用 ``--structure-dir`` 复用已有结构标签，跳过结构标签阶段。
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
REPO_ROOT = HERE.parent.parent
DEFAULT_GROUP = "固定调简谱·钢琴双手"
CURVE_GROUP_SUFFIX = "·速度曲线"
DEFAULT_CURVE_GROUP = f"{DEFAULT_GROUP}{CURVE_GROUP_SUFFIX}"


def _jp_command(
    score_jp: Path,
    score_midi: Path,
    summary_path: Path,
    summary: dict,
    *,
    title: str,
    comment: str,
    key_arg: str,
    with_curve: bool,
) -> list[str]:
    """构造一份双手谱的 ``piano2jp.py jp`` 生成命令。"""
    cmd = [
        sys.executable, str(HERE / "piano2jp.py"), "jp",
        "--musicxml", str(score_midi),
        "--score-midi", str(score_midi),
        "--out", str(score_jp),
        "--title", title,
        "--comment", comment,
        "--tempo", str(summary["tempo_bpm"]),
    ]
    if with_curve:
        cmd.extend(["--curve-summary", str(summary_path), "--curve-text", ""])
    if key_arg:
        cmd.extend(["--key-changes", key_arg])
    return cmd


def _run(cmd: list[str], *, cwd: Path | None = None) -> None:
    print("[piano2hands] $ " + " ".join(str(c) for c in cmd), flush=True)
    subprocess.run(cmd, cwd=str(cwd) if cwd else None, check=True)


def _run_transkun(audio: Path, out_midi: Path, device: str) -> None:
    out_midi.parent.mkdir(parents=True, exist_ok=True)
    try:
        _run(
            [
                sys.executable, "-m", "transkun.transcribe",
                str(audio), str(out_midi), "--device", device,
            ]
        )
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(
            "Transkun 转写失败：请确认当前 Python 环境已安装 transkun，"
            "且系统可解码该音频（需要 ffmpeg/ffprobe）。"
        ) from exc
    if not out_midi.exists():
        raise RuntimeError(f"Transkun 未生成演奏 MIDI：{out_midi}")


def _run_structure_stage(audio: Path, out_dir: Path, launcher: Path) -> None:
    if not launcher.is_file():
        raise RuntimeError(f"找不到默认转写启动器：{launcher}")
    flags = [
        "--output", str(out_dir),
        "--no-jianpu",
        "--melody-only",
        "--no-chords-tsumugi",
        "--no-genres",
    ]
    if os.name == "nt":
        cmd = ["cmd", "/c", str(launcher), str(audio), *flags]
    else:
        cmd = ["bash", str(launcher), str(audio), *flags]
    print("[piano2hands] 结构标签阶段：SheetSage2-Refined（只出结构标签，不排默认简谱）", flush=True)
    print("[piano2hands] $ " + " ".join(cmd), flush=True)
    try:
        subprocess.run(cmd, stdin=subprocess.DEVNULL, check=True)
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(
            f"结构标签阶段失败（退出码 {exc.returncode}）：请查看上方日志，"
            "确认 SheetSage2-Refined 环境与音频可正常转写。"
        ) from exc


def _structure_ready(structure_dir: Path) -> None:
    required = ("meter.lab", "key.lab", "beat.lab", "downbeat.lab")
    missing = [name for name in required if not (structure_dir / name).exists()]
    if missing:
        raise RuntimeError(
            f"结构先验目录缺少 {', '.join(missing)}：{structure_dir}。"
            "请确认结构标签阶段已成功完成。"
        )


def _key_changes_arg(summary: dict) -> str:
    changes = summary.get("key_changes") or {}
    parts = [f"{bar}:{key}" for bar, key in changes.items() if int(bar) != 1]
    return ",".join(parts)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audio", required=True, help="源音频路径")
    parser.add_argument("--out-dir", required=True, help="歌曲产物目录")
    parser.add_argument("--structure-dir", default=None, help="已有结构标签目录（调试/复用；给了就跳过结构标签阶段）")
    parser.add_argument("--launcher", default=None, help="默认转写启动器路径（默认 start-sheetsage2.cmd/.sh）")
    parser.add_argument("--group", default=DEFAULT_GROUP, help="无速度曲线谱组目录名（排在前）")
    parser.add_argument(
        "--curve-group",
        default=None,
        help=f"带速度曲线谱组目录名（默认 <group>{CURVE_GROUP_SUFFIX}）",
    )
    parser.add_argument("--title", default="", help="谱面标题")
    parser.add_argument("--performance-midi", default=None, help="已有 Transkun 演奏 MIDI（调试/复用）")
    parser.add_argument("--pm2s-repo", default=os.environ.get("PIANO2JP_PM2S_REPO", ""), help="PM2S 仓库路径")
    parser.add_argument("--device", default=os.environ.get("PIANO2JP_DEVICE", "cpu"), help="Transkun 设备")
    parser.add_argument("--musescore", default=None, help="MuseScore 可执行文件路径")
    parser.add_argument("--node", default=None, help="Node.js 可执行文件路径")
    parser.add_argument("--render-python", default=None, help="带 Playwright 的 Python，用于渲染谱面 PNG/SVG")
    parser.add_argument("--skip-render", action="store_true", help="跳过 PNG/SVG 渲染（仅调试）")
    args = parser.parse_args(argv)

    audio = Path(args.audio).expanduser().resolve()
    out_dir = Path(args.out_dir).expanduser().resolve()
    structure_dir = Path(args.structure_dir).expanduser().resolve() if args.structure_dir else out_dir
    group_dir = out_dir / args.group
    group_dir_curve = out_dir / (args.curve_group or f"{args.group}{CURVE_GROUP_SUFFIX}")
    work_dir = out_dir / ".piano2hands"
    if not audio.exists():
        raise FileNotFoundError(f"音频不存在：{audio}")

    pm2s_repo = Path(args.pm2s_repo).expanduser().resolve() if args.pm2s_repo else None
    if not pm2s_repo or not (pm2s_repo / "pm2s").is_dir():
        raise RuntimeError(
            "未找到 PM2S 仓库：请设置环境变量 PIANO2JP_PM2S_REPO（应包含 pm2s/ 目录），"
            "或在启动参数里传 --pm2s-repo。"
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    if args.structure_dir is None:
        launcher = (
            Path(args.launcher).expanduser().resolve()
            if args.launcher
            else REPO_ROOT / ("start-sheetsage2.cmd" if os.name == "nt" else "start-sheetsage2.sh")
        )
        _run_structure_stage(audio, out_dir, launcher)
    _structure_ready(structure_dir)

    work_dir.mkdir(parents=True, exist_ok=True)
    group_dir.mkdir(parents=True, exist_ok=True)
    group_dir_curve.mkdir(parents=True, exist_ok=True)

    performance_midi = (
        Path(args.performance_midi).expanduser().resolve()
        if args.performance_midi
        else work_dir / "performance.mid"
    )
    if args.performance_midi:
        if not performance_midi.exists():
            raise FileNotFoundError(f"演奏 MIDI 不存在：{performance_midi}")
        print(f"[piano2hands] 复用演奏 MIDI：{performance_midi}", flush=True)
    else:
        print(f"[piano2hands] Transkun V2 转写：{audio.name}", flush=True)
        _run_transkun(audio, performance_midi, args.device)

    if str(HERE) not in sys.path:
        sys.path.insert(0, str(HERE))
    from ref_quantize import reference_quantize  # noqa: E402

    score_midi = work_dir / "score.mid"
    summary_path = work_dir / "summary.json"
    print(f"[piano2hands] PM2S 分左右手 + 结构先验量化：{structure_dir}", flush=True)
    summary = reference_quantize(
        performance_midi,
        score_midi,
        pm2s_repo,
        meter=None,
        structure_dir=structure_dir,
    )
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[piano2hands] 量化完成：{summary['meter']} / {summary['total_bars']} 小节 / "
        f"{summary['tempo_bpm']:g} BPM / 右手 {summary['right_hand_notes']} 音 / 左手 {summary['left_hand_notes']} 音",
        flush=True,
    )

    title = args.title.strip() or out_dir.name
    if not args.title.strip() and " - " in title:
        title = title.split(" - ", 1)[1].strip() or title
    comment = (
        f"纯钢琴双手谱 · 结构标签先验 {summary['meter']} / {summary['total_bars']} 小节"
        "（右手 / 左手 2 行 · 起音简化版）"
    )
    score_jp = group_dir / "score.jp"
    score_jp_curve = group_dir_curve / "score.jp"
    key_arg = _key_changes_arg(summary)
    # 直接把量化后的 score.mid 交给 build_jpfun：
    # 6/8 等非四分拍号经 MuseScore 的 MIDI 导入会错位，导致后半段音符丢失。
    # 先排无速度曲线版（固定基准速度，作为默认），再排带 @tempoCurve 的回放版。
    for out_jp, with_curve in ((score_jp, False), (score_jp_curve, True)):
        _run(
            _jp_command(
                out_jp,
                score_midi,
                summary_path,
                summary,
                title=title,
                comment=comment,
                key_arg=key_arg,
                with_curve=with_curve,
            )
        )

    # 留一份可读的量化摘要，便于排查“为什么是这个拍号/小节数”。
    summary_text = json.dumps(summary, ensure_ascii=False, indent=2)
    for gdir in (group_dir, group_dir_curve):
        (gdir / "piano2hands_summary.json").write_text(summary_text, encoding="utf-8")

    if not args.skip_render:
        cli = REPO_ROOT / "sheet2jp" / "dist" / "cli.mjs"
        if not cli.exists():
            raise RuntimeError(f"缺少谱面渲染入口：{cli}")
        node = args.node or shutil.which("node")
        if not node:
            raise RuntimeError("未找到 Node.js：请设置 PIANO2JP_NODE 或在启动参数里传 --node。")
        render_python = args.render_python or os.environ.get("PIANO2JP_RENDER_PY") or sys.executable
        for out_jp in (score_jp, score_jp_curve):
            print(f"[piano2hands] 渲染谱面预览 PNG/SVG：{out_jp.parent.name}", flush=True)
            _run(
                [
                    node, str(cli), str(out_jp),
                    "-f", "png,svg", "--python", render_python, "-q",
                ],
                cwd=REPO_ROOT,
            )

    print(f"产物目录：{out_dir}", flush=True)
    print(f"纯钢琴双手谱（无速度曲线）：{score_jp}", flush=True)
    print(f"纯钢琴双手谱（速度曲线）：{score_jp_curve}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001
        print(f"[piano2hands] 失败：{exc}", file=sys.stderr, flush=True)
        raise SystemExit(1)