#!/usr/bin/env python3
"""分 stem 出「真·双声部」谱：demucs 分离人声/伴奏 → 各自跑一次 SheetSage2（CPU）→ 拼成新曲库条目。

为什么要它
----------
SheetSage2-Refined 是单声部模型（`melody.py:2`「Onsets and Frames for one line」、
`heads.py:12`「vocal and instrument tracks almost never sound together」），整曲混音里
人声轨和器乐轨**同时发声的音符对恒为 0**——间奏里在唱的那条线直接被伴奏挤掉了。
把伴奏剥开、各转一遍，两条线才可能同时存在（实测 2026-10-27：0 → 1148 对）。

产物是一个新的曲库条目 `<歌名>·stem双声部/`，**原歌目录一个字节都不动**（里面有手工改过的谱）。
beat/key/chord/structure 一律沿用全混音那份（节奏与和声从完整混音判断更准），
只有两条 melody 换成 stem 版；下游 `--all-voices`、五线谱、分声部试听全部照用。

GPU 只给 demucs
---------------
实测（RX 6750 GRE 12GB + comfyui_env 那套 ROCm 栈）：demucs 5.0 min → **46 s**、显存只多 1.4GB；
SheetSage2 只有 1.1× 而且整首会把 12GB 撑爆（torch 占到 10.8GB 后 SDPA 崩），所以转写固定留在 CPU。

用法
----
    python tools/audio/stem_voices.py <已转写歌曲目录> [--audio 源音频] [--device auto|gpu|cpu]

    --audio PATH   源音频；不给就从产物根的 audio_sources.json 里查
    --device       分离用哪个 torch；auto＝GPU 解释器（STEMS_GPU_PY 或旧 conda 环境的
                   sheetsage2-gpu）可用就 GPU，否则 CPU
    --force-split  已有的 stem 不用，重分离一遍
    --cache-keep N 分离中间文件（.stems/，约 99MB/首）保留最近几首，默认 3；-1 都不清、0 跑完即删
                   （也可用环境变量 STEMS_CACHE_KEEP 设全局默认）
    --keep-only    只出到 lab，不排简谱（调试用）

耗时约 8 分钟/首（GPU 分离 46s + 两次 CPU 转写 3.4/4.3 min）。
每首的 vocals/no_vocals.wav 先留在产物根的 .stems/ 里（连着返工省一次分离），
新条目落盘后按「最近使用」只留 3 首，更早的自动回收。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

TOOLS = Path(__file__).resolve().parent.parent          # 仓库根 <AI>/tools/jianpu-craft
sys.path.insert(0, str(TOOLS / "score-browser"))
import paths_config as pcfg  # noqa: E402  Refined/TIFA 子进程；纯标准库路径解析层
AI_ROOT = pcfg.detect_ai_root(TOOLS, os.environ)   # 仅显式/可识别旧布局；新布局为 None
ROOT_DEFAULT = pcfg.effective_data_root(
    environ=os.environ, platform=sys.platform, here=TOOLS / "score-browser",
    legacy_ai_root=AI_ROOT,
)[0]
SHEET2JP = TOOLS / "sheet2jp"
REFINED_ROOT = pcfg.resolve_refined_root(TOOLS, os.environ, sys.platform, ai_root=AI_ROOT)
# 权重默认在全局 HF 缓存；直连 huggingface.co 会 502，统一走国内镜像
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
STEM_SUFFIX = "·stem双声部"
DEMUCS_MODEL = "htdemucs_ft"
# 分离中间文件（.stems/）默认保留最近几首：连着调同一首时省掉一次分离（GPU 46s / CPU 5 分钟）
CACHE_KEEP_DEFAULT = 3
# demucs 会去 huggingface.co 做 HEAD 检查，本机连不上会白等 5 轮重试（实测浪费 10 分钟）——一律离线
OFFLINE_ENV = {"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def cpu_python() -> Path:
    """跑转写的环境（CPU torch）——就是当前进程，只用它的解释器路径记账"""
    return Path(sys.executable)


def _conda_py(name: str) -> Path | None:
    prefix = os.environ.get("CONDA_PREFIX")
    if prefix and Path(prefix).name == name:
        p = Path(prefix) / "bin" / "python"
        if p.is_file():
            return p
    for base in (Path.home() / "miniconda3", Path.home() / "anaconda3",
                 Path.home() / "miniforge3", Path("/opt/conda")):
        p = base / "envs" / name / "bin" / "python"
        if p.is_file():
            return p
    return None


def find_demucs_python(want: str) -> tuple[Path | None, str]:
    """返回 (能用 GPU 的解释器或 CPU 兜底解释器, 'cuda'|'cpu')"""
    root_py = REFINED_ROOT / "venv" / ("Scripts" if sys.platform == "win32" else "bin") / (
        "python.exe" if sys.platform == "win32" else "python")
    gpu_cands = [Path(os.environ["STEMS_GPU_PY"])] if os.environ.get("STEMS_GPU_PY") else []
    gpu_cands += [_conda_py("sheetsage2-gpu"), root_py]
    cpu_cands = [Path(os.environ["STEMS_PY"])] if os.environ.get("STEMS_PY") else []
    cpu_cands += [root_py, _conda_py("sheetsage2"), cpu_python()]
    if want in ("gpu", "auto"):
        for p in gpu_cands:
            if p is None or not p.is_file():
                continue
            r = subprocess.run([str(p), "-c",
                                "import torch;print('yes' if torch.cuda.is_available() else 'no')"],
                               capture_output=True, text=True, timeout=180)
            if (r.stdout or "").strip().endswith("yes"):
                return p, "cuda"
            if want == "gpu":
                log(f"⚠️  {p} 里 torch.cuda.is_available() 为假，GPU 用不了")
    if want == "gpu":
        return None, "cpu"
    for p in cpu_cands:
        if p is not None and p.is_file():
            return p, "cpu"
    return cpu_python(), "cpu"


def refined_paths() -> tuple[str, str]:
    """Refined 代码与权重：安装根优先，旧布局 ~/sheetref 自动兼容，
    权重缺失时交给全局 HF 缓存（与启动器同一套规则）。"""
    pkg = os.environ.get("REFINED_PKG")
    if not pkg:
        candidates = (REFINED_ROOT / "SheetSage2-Refined", Path.home() / "sheetref" / "ss2ref")
        pkg = next((str(c) for c in candidates
                    if (c / "sheetsage2_refined" / "__main__.py").is_file()),
                   str(REFINED_ROOT / "SheetSage2-Refined"))
    model = os.environ.get("REFINED_MODEL")
    if not model:
        candidates = (REFINED_ROOT / "model", Path.home() / "sheetref" / "model2")
        model = next((str(c) for c in candidates if (c / "config.json").is_file()), "")
        if not model:
            try:
                from huggingface_hub import snapshot_download
                model = snapshot_download("anime-song/SheetSage2-Refined")
            except Exception as e:
                raise SystemExit(f"❌ 解析 Refined 权重失败（{e}）；"
                                 f"设 REFINED_MODEL 指向含 config.json 的目录，或检查网络") from e
    return pkg, model


def demucs_split(audio: Path, py: Path, device: str, stash: Path, force: bool) -> tuple[Path, Path]:
    """人声/伴奏两个 stem 落到 stash/htdemucs_ft/<音频名>/；已有就复用（省 46s）"""
    out = stash / DEMUCS_MODEL / audio.stem
    voc, other = out / "vocals.wav", out / "no_vocals.wav"
    if not force and voc.is_file() and other.is_file() and voc.stat().st_size > 1000:
        log(f"复用已分离的 stem：{out}")
        return voc, other
    stash.mkdir(parents=True, exist_ok=True)
    cmd = [str(py), "-m", "demucs", "-n", DEMUCS_MODEL, "-d", device,
           "--two-stems=vocals", "-o", str(stash), str(audio)]
    env = {**os.environ, **OFFLINE_ENV}
    log(f"demucs 分离中（{DEMUCS_MODEL}，device={device}，py={py.name} 所在 env）…")
    t = time.time()
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env=env, timeout=3600)
    if r.returncode != 0:
        tail = ((r.stdout or "") + (r.stderr or ""))[-1200:]
        raise SystemExit(f"❌ demucs 退出码 {r.returncode}\n{tail}")
    for f in (voc, other):
        if not f.is_file():
            raise SystemExit(f"❌ demucs 跑完但没找到 {f}")
    log(f"分离完成 {time.time() - t:.0f}s → {out}")
    return voc, other


def dir_size(p: Path) -> int:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())


def prune_stem_cache(root: Path, current: Path, keep: int) -> None:
    """.stems/ 里每首留 vocals+no_vocals 两个 wav（约 99MB），没人收就会一直涨。
    只留最近 keep 首——连着返工时省一次分离（GPU 46s / CPU 5 分钟），更早的不会再用到了。"""
    if keep < 0:
        return
    stash_root = root / ".stems"
    if not stash_root.is_dir():
        return
    current.touch()                      # 按「刚没用过」淘汰会误删手上这首，先看使用时间
    entries = [p for p in stash_root.iterdir() if p.is_dir()]
    entries.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    freed = 0
    for p in entries[keep:]:
        size = dir_size(p)
        shutil.rmtree(p, ignore_errors=True)
        freed += size
        log(f"🧹 回收旧的分 stem 缓存：{p.name}（{size / 1e6:.0f}MB）")
    if freed:
        log(f"🧹 .stems 缓存：保留最近 {keep} 首，本次回收 {freed / 1e6:.0f}MB")


def transcribe(wav: Path, pkg: str, model: str) -> dict[str, str]:
    """一个 stem → 那套 lab 文本（复用主管线的转换，不改任何音乐判断）"""
    sys.path.insert(0, str(TOOLS / "audio"))
    import refined_transcribe as rt
    log(f"转写 {wav.name} …")
    t = time.time()
    rec = rt.run_model(str(wav), model, pkg, "cpu")
    labs = rt.events_to_labs(rec)
    n = labs.get("melody_full.lab", "").count("\n")
    log(f"  完成 {time.time() - t:.0f}s  音符 {n} 个")
    return labs


def merge_full(voc_rows: str, ins_rows: str) -> str:
    """melody_full.lab = 两条线合并按 (起, 音高) 排序，第 4 列恒为 1（与主管线一致）"""
    rows = [l for l in voc_rows.splitlines() + ins_rows.splitlines() if l.strip()]

    def key(l):
        f = l.split("\t")
        return (float(f[0]), int(float(f[2])))

    return "\n".join(sorted(rows, key=key)) + "\n"


def song_octave(song: Path) -> str:
    rep = song / "固定调简谱" / "report.json"
    try:
        return str(json.loads(rep.read_text(encoding="utf-8")).get("octaveShift", "auto"))
    except Exception:
        return "auto"


def main() -> int:
    ap = argparse.ArgumentParser(description="分 stem 出真双声部谱（GPU 只做分离）")
    ap.add_argument("song", help="已转写的歌曲目录（要有 beat.lab；没有 melody_vocal.lab 也能跑）")
    ap.add_argument("--audio", default="", help="源音频；不给就查 audio_sources.json")
    ap.add_argument("--device", choices=["auto", "gpu", "cpu"], default="auto")
    ap.add_argument("--root", default=str(ROOT_DEFAULT), help="产物根（曲库）")
    ap.add_argument("--force-split", action="store_true")
    ap.add_argument("--cache-keep", type=int,
                    default=int(os.environ.get("STEMS_CACHE_KEEP", CACHE_KEEP_DEFAULT)),
                    help=".stems/ 里分离中间文件（约 99MB/首）保留最近几首；-1＝都不清，0＝本次跑完就删")
    ap.add_argument("--keep-only", action="store_true", help="只落 lab，不排简谱")
    args = ap.parse_args()

    if sys.platform == "win32":
        raise SystemExit("分 stem 这条路目前只接了 Linux（demucs/ROCm 环境在 Linux 侧）；"
                         "Windows 侧请先用 tools/start-sheetsage2.sh 的等价流程手工跑")

    song = Path(args.song).resolve()
    if not song.is_dir():
        raise SystemExit(f"❌ 歌曲目录不存在：{song}")
    # 只有 beat.lab 是硬依赖：stem 版两条 melody 来自分离后的干声转写，原曲目录那条人声线
    # 全程不读——它恰恰经常在（vocal_notes=0 时整条缺失，正是需要分 stem 的那批曲目）
    if not (song / "beat.lab").is_file():
        raise SystemExit("❌ 缺少 beat.lab：这一首还没转写过？")
    if not (song / "melody_vocal.lab").is_file():
        log("[i] 原曲目录没有 melody_vocal.lab（混音里模型没认出人声），改用分离后的干声重转写")
    root = Path(args.root).resolve()

    # ---- 源音频 ----
    audio = Path(args.audio) if args.audio else None
    if audio is None:
        srcs = root / "audio_sources.json"
        try:
            got = json.loads(srcs.read_text(encoding="utf-8")).get(song.name)
            audio = Path(got) if got else None
        except Exception:
            audio = None
    if audio is None or not audio.is_file():
        raise SystemExit(f"❌ 找不到这首歌的源音频（{audio or '未记录'}）；"
                         f"网页上用「🎵 原曲」重新定位，或命令行传 --audio PATH")

    # ---- 分离 ----
    dpy, device = find_demucs_python(args.device)
    if dpy is None:
        raise SystemExit("❌ 指定了 GPU 分离但用不了：候选解释器里 torch.cuda.is_available() 为假。"
                         "改用 --device auto（自动回落 CPU）或 cpu")
    stems = root / ".stems" / song.name          # 隐藏目录：曲库列表会跳过点开头，不污染歌曲条目
    has_demucs = subprocess.run([str(dpy), "-c", "import demucs"],
                                capture_output=True).returncode == 0
    if not has_demucs:
        raise SystemExit(f"❌ 分离环境没装 demucs：{dpy}\n"
                         f"   {dpy} -m pip install demucs")
    voc_wav, other_wav = demucs_split(audio, dpy, device, stems, args.force_split)

    # ---- 两遍 CPU 转写 ----
    pkg, model = refined_paths()
    lv = transcribe(voc_wav, pkg, model)
    li = transcribe(other_wav, pkg, model)
    voc_rows = lv.get("melody_vocal.lab") or lv.get("melody_full.lab") or ""
    ins_rows = li.get("melody_instrumental.lab") or li.get("melody_full.lab") or ""
    if not voc_rows or not ins_rows:
        raise SystemExit("❌ stem 转写没给出两条 melody 线（人声/伴奏至少有一边是空的）")

    # ---- 组装新条目：节奏和和声沿用全混音，只有两条 melody 换成 stem 版 ----
    dest = song.parent / (song.name + STEM_SUFFIX)
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    for name in ("beat.lab", "downbeat.lab", "meter.lab", "key.lab", "chord.lab",
                 "structure.lab", "result.json"):
        if (song / name).is_file():
            shutil.copy2(song / name, dest / name)
    (dest / "melody_vocal.lab").write_text(voc_rows, encoding="utf-8")
    (dest / "melody_instrumental.lab").write_text(ins_rows, encoding="utf-8")
    (dest / "melody_full.lab").write_text(merge_full(voc_rows, ins_rows), encoding="utf-8")
    n_pair = 0
    for a in voc_rows.splitlines():
        f1 = a.split("\t")
        if len(f1) < 2:
            continue
        for b in ins_rows.splitlines():
            g = b.split("\t")
            if len(g) >= 2 and float(g[0]) < float(f1[1]) and float(g[1]) > float(f1[0]):
                n_pair += 1
    log(f"组装完成：人声 {voc_rows.count(chr(10))} 音 / 器乐 {ins_rows.count(chr(10))} 音 / "
        f"同时发声音符对 {n_pair}（全混音转写这里恒为 0）")
    prune_stem_cache(root, stems, args.cache_keep)   # 新条目已经落盘，分离中间文件可以收了
    if args.keep_only:
        print(f"产物目录：{dest}")
        return 0

    # ---- 排双声部简谱（下游零改动：--all-voices 认的就是这两个 lab）----
    cmd = ["node", str(SHEET2JP / "dist" / "cli.mjs"), str(dest), "-o", str(dest),
           "-f", "jp,svg,je", "--all-voices", "--octave-shift", song_octave(song)]
    log("排简谱（人声 + 器乐两行）…")
    r = subprocess.run(cmd, cwd=SHEET2JP, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=900)
    if r.returncode != 0:
        print(((r.stdout or "") + (r.stderr or ""))[-1500:])
        raise SystemExit(f"❌ 简谱生成失败（退出码 {r.returncode}），lab 产物已保留在 {dest}")
    made = [p.name for p in sorted(dest.iterdir()) if p.is_dir() and not p.name.startswith(".")]
    log("谱面产物：" + "、".join(made))
    # 这行是给 score-browser 认产物目录用的（_finalize 里正则匹配「产物目录：」）
    print(f"产物目录：{dest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
