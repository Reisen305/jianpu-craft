#!/usr/bin/env python3
"""首跑自检 / doctor（只读）：目录、运行时、模型、HF 边界、授权状态、端口、本机选择后端。

把 pick_port.py / server_probe.py / native_pick.py 里的探测能力收成一处，只做「看一眼」：

- 不建目录、不写文件、不下载模型、不弹授权对话框、不改任何配置；
- 可以安全地在只读代码安装上跑（需要写入的项只报「不可写」，不会尝试修复）；
- MODELS_HOME 为空但 HF 缓存里已有默认权重时，按「可用」处理，不误报模型缺失。

用法：

    cd score-browser
    python doctor.py            # 人读输出；有 fail 时退出码 1
    python doctor.py --json     # 机器读（CI / 工单贴日志）
    python doctor.py --port 8385

打印顺序即排查顺序；每条带 hint，照提示做即可。
"""
from __future__ import annotations

import sys

# 「只读」第一层：本进程不写 __pycache__ / .pyc。必须在导入任何项目模块之前设置，
# 否则 import paths_config / native_pick 时字节码已经落盘了。
# 第二层（第三方模块初始化、子进程）由 test_doctor_readonly.py 做文件系统快照证明。
sys.dont_write_bytecode = True

import json
import os
import shutil
import subprocess
from pathlib import Path

import paths_config as pcfg
import piano2jp_config as p2jcfg
from node_runtime import node_available, node_bin

HERE = Path(__file__).resolve().parent
IS_WIN = pcfg.is_windows_platform()
DEFAULT_REPO = "anime-song/SheetSage2-Refined"

OK, WARN, FAIL, SKIP = "ok", "warn", "fail", "skip"


class Report:
    def __init__(self) -> None:
        self.items: list[dict] = []
        self.section = ""

    def add(self, status: str, name: str, detail: str = "", hint: str = "") -> None:
        self.items.append({"section": self.section, "status": status,
                           "name": name, "detail": detail, "hint": hint})

    def ok(self, name, detail="", hint=""):
        self.add(OK, name, detail, hint)

    def warn(self, name, detail="", hint=""):
        self.add(WARN, name, detail, hint)

    def fail(self, name, detail="", hint=""):
        self.add(FAIL, name, detail, hint)

    def skip(self, name, detail="", hint=""):
        self.add(SKIP, name, detail, hint)

    def counts(self) -> dict:
        out = {OK: 0, WARN: 0, FAIL: 0, SKIP: 0}
        for it in self.items:
            out[it["status"]] += 1
        return out


def _fmt(p) -> str:
    return str(p) if p is not None else ""


def _exists_dir(p) -> bool:
    try:
        return Path(p).is_dir()
    except (OSError, TypeError, ValueError):
        return False


def _writable(p) -> "bool | None":
    """权限位判断，不落盘（doctor 只读）。路径不存在返回 None。"""
    try:
        p = Path(p)
        if not p.exists():
            return None
        return os.access(str(p), os.W_OK)
    except (OSError, ValueError):
        return None


def _dec(raw: bytes) -> str:
    """子进程输出解码：Windows 上可能是 UTF-8 也可能还是 CP936，坏字节替换即可。"""
    if not raw:
        return ""
    for enc in ("utf-8", "cp936", sys.getfilesystemencoding() or "utf-8"):
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return raw.decode("utf-8", "replace")


def _tail(text: str, n: int = 2) -> str:
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    return " / ".join(lines[-n:])


def _venv_base_missing(python_exe: Path) -> str:
    """venv 的 pyvenv.cfg 里 home 指向的 base Python 是否还在（常见「venv 建好后 base 被删」）。

    只读 pyvenv.cfg，不执行解释器。返回缺失的 home 路径，正常 / 没有 cfg 时返回 ""。
    """
    cfg = Path(python_exe).parent.parent / "pyvenv.cfg"
    try:
        text = cfg.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    for line in text.splitlines():
        if line.strip().lower().startswith("home"):
            _, _, val = line.partition("=")
            home = val.strip()
            if home and not Path(home).is_dir():
                return home
    return ""


def _hf_hub_cache() -> Path:
    home = os.environ.get("HF_HOME") or os.path.expanduser("~/.cache/huggingface")
    return Path(os.environ.get("HF_HUB_CACHE") or os.path.join(home, "hub"))


def _hf_snapshot(repo: str = DEFAULT_REPO) -> "Path | None":
    d = _hf_hub_cache() / ("models--" + repo.replace("/", "--")) / "snapshots"
    if not _exists_dir(d):
        return None
    try:
        for child in sorted(d.iterdir()):
            if child.is_dir() and any(child.iterdir()):
                return child
    except OSError:
        return None
    return None


# ---- 各段检查 --------------------------------------------------------------
def check_env(rep: Report, root: Path, root_info: dict) -> None:
    rep.section = "环境与目录"
    rep.ok("平台 / Python", f"{sys.platform} · {sys.version.split()[0]}")
    rep.ok("只读模式", "不写 __pycache__、不建目录、不写配置；副作用由 test_doctor_readonly.py 快照验证")
    rep.ok("代码目录（APP_HOME，只读即可）", _fmt(HERE))

    writable = _writable(HERE)
    if writable is False:
        rep.ok("代码目录不可写", "只读安装：授权状态与产物都不写这里（E3 已分离）")
    else:
        rep.ok("代码目录权限", "可写（开发机正常；公开安装建议只读）")

    if _exists_dir(root):
        w = _writable(root)
        (rep.ok if w is not False else rep.fail)(
            "数据根（DATA_HOME）", _fmt(root),
            "" if w is not False else "数据根不可写：歌曲 / 队列日志都写不进去",
        )
    else:
        rep.warn("数据根（DATA_HOME）", f"{root} 不存在",
                 "首次启动会自动创建；也可设 JIANPU_DATA_HOME / SHEETSAGE2_OUT_ROOT 指定")
    rep.ok("数据根来源", root_info.get("source", ""))
    for note in root_info.get("notices", []):
        rep.warn("数据根提示", note)

    for kind, label in ((pcfg.Home.STATE, "状态根（STATE_HOME）"),
                        (pcfg.Home.CONFIG, "配置根（CONFIG_HOME）"),
                        (pcfg.Home.CACHE, "缓存根（CACHE_HOME）"),
                        (pcfg.Home.RUNTIME, "运行时根（RUNTIME_HOME）"),
                        (pcfg.Home.MODELS, "模型根（MODELS_HOME）")):
        p, info = pcfg.resolve_home(kind)
        if _exists_dir(p):
            rep.ok(label, _fmt(p) + f"（{info['source']}）")
        else:
            rep.skip(label, _fmt(p) + f"（{info['source']}，尚未创建）")


def check_auth(rep: Report) -> None:
    rep.section = "文件授权（只读）"
    state_home, _ = pcfg.resolve_home(pcfg.Home.STATE)
    new_file = state_home / "allowed_roots.txt"
    legacy_file = pcfg.legacy_fixed_roots_file(HERE)

    if new_file.exists():
        active, source = new_file, "state"
    elif legacy_file.exists():
        active, source = legacy_file, "legacy"
    else:
        active, source = new_file, "state"

    if source == "legacy":
        rep.warn("固定授权仍读旧位置", _fmt(active),
                 f"首次固定/取消固定会自动复制到 {new_file}，旧文件保留不删")
    else:
        rep.ok("固定授权文件", _fmt(active) + ("（尚未创建）" if not active.exists() else ""))

    lines: list[str] = []
    try:
        for raw in active.read_text(encoding="utf-8-sig", errors="replace").splitlines():
            s = raw.strip()
            if s and not s.startswith(("#", ";")):
                lines.append(s)
    except OSError:
        pass
    alive = 0
    for line in lines:
        try:
            p = Path(os.path.expandvars(line)).expanduser()
            if p.is_dir():
                alive += 1
        except (OSError, ValueError, RuntimeError):
            pass
    if lines:
        rep.ok("固定授权条目", f"{len(lines)} 条，本机存在 {alive} 条")
        if alive < len(lines):
            rep.warn("有授权条目在本机不存在", f"{len(lines) - alive} 条被跳过",
                     "另一套系统的路径属正常；本机路径不存在则从设置页取消固定")

    env_roots = [v.strip() for v in (os.environ.get("JP_ALLOWED_ROOTS") or "").split(os.pathsep) if v.strip()]
    if env_roots:
        rep.ok("JP_ALLOWED_ROOTS", f"{len(env_roots)} 条（仅启动前生效）")
    music = pcfg.user_music_dir()
    rep.ok("默认媒体根", _fmt(music) + ("" if _exists_dir(music) else "（不存在，已跳过）"))


def check_runtime(rep: Report) -> None:
    rep.section = "运行时"
    node = node_bin() if node_available() else None
    rep.ok("node", node or "PATH 中未找到", "" if node else "编译/排版需要 node（winget / apt 安装，或设 JIANPU_NODE）")
    npm = shutil.which("npm")
    rep.skip("npm", npm or "未找到（只在重装 sheet2jp 时需要）")

    dist = HERE.parent / "sheet2jp" / "dist" / "cli.mjs"
    (rep.ok if dist.is_file() else rep.fail)(
        "简谱编译入口 sheet2jp/dist/cli.mjs", _fmt(dist),
        "" if dist.is_file() else "缺构建产物：在 sheet2jp/ 里 npm install && npm run build",
    )
    jpfun = HERE.parent / "jpfun-core"
    if jpfun.is_dir():
        rep.ok("jpfun-core", _fmt(jpfun))
    else:
        rep.warn("jpfun-core", "未找到（随仓目录）", "确认 clone 完整：git status / git submodule")

    ff = shutil.which("ffmpeg")
    (rep.ok if ff else rep.warn)(
        "ffmpeg", ff or "PATH 中未找到",
        "" if ff else "对齐器要按块切音频：winget install Gyan.FFmpeg",
    )

    ai = pcfg.detect_ai_root(HERE.parent, os.environ)
    refined_root = pcfg.resolve_refined_root(HERE.parent, os.environ, sys.platform, ai_root=ai)
    exe = "python.exe" if IS_WIN else "python"
    # 与服务端同一顺序：REFINED_GPU_PY > venv-rocm10 > venv-rocm > venv（CPU 默认）。
    cands: list[Path] = []
    env_py = (os.environ.get("REFINED_GPU_PY") or "").strip()
    if env_py:
        cands.append(Path(env_py))
    cands += [refined_root / n / ("Scripts" if IS_WIN else "bin") / exe
              for n in ("venv-rocm10", "venv-rocm", "venv")]
    present = [c for c in cands if c.is_file()]
    if not present:
        rep.warn("Refined 解释器", "、".join(_fmt(c) for c in cands) + " 都不存在",
                 "转写需要：运行 install.cmd / install.sh 或 rebuild-venv 脚本")
    else:
        probe_env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8",
                         PYTHONDONTWRITEBYTECODE="1")
        errors: list[str] = []
        good = None
        for cand in present:
            try:
                r = subprocess.run([str(cand), "-c", "import numpy, sys; print(sys.version.split()[0])"],
                                   capture_output=True, timeout=60, env=probe_env)
            except Exception as e:                   # noqa: BLE001 只读探测
                errors.append(f"{cand.name}: {e}")
                continue
            if r.returncode == 0:
                good = (cand, _dec(r.stdout).strip())
                break
            errors.append(f"{cand.parent.parent.name}: {_tail(_dec(r.stderr)) or 'rc=%d' % r.returncode}")
        if good:
            rep.ok("Refined 解释器", _fmt(good[0]))
            rep.ok("Refined 环境 numpy", "numpy 可导入 · Python " + good[1])
            broken = []
            for cand in present:
                if cand == good[0]:
                    continue
                home = _venv_base_missing(cand)
                if home:
                    broken.append(f"{cand.parent.parent.name}（base Python 已不存在：{home}）")
            if broken:
                rep.warn("其他 Refined 环境已失效", "；".join(broken),
                         "CPU 兜底路径仍可能选中它们；不用 CPU 跑可忽略，否则删掉重建")
        else:
            rep.fail("Refined 解释器不可用", "；".join(errors),
                     "venv 指向已被删除的 base Python 时就是这样：删掉坏的 venv 后跑 rebuild-venv.cmd / .sh")

    model = Path(os.environ.get("REFINED_MODEL") or (refined_root / "model"))
    if _exists_dir(model):
        rep.ok("Refined 权重", _fmt(model))
    else:
        snap = _hf_snapshot()
        if snap:
            rep.ok("Refined 权重", f"HF 缓存快照：{snap}",
                   "MODELS_HOME 为空不算缺失：权重在 HF 缓存中，首次运行不会重复下载")
        else:
            rep.warn("Refined 权重", _fmt(model) + " 不存在",
                     "首次转写会从 HuggingFace 下载；离线环境请先预置 REFINED_MODEL")

    tifa = pcfg.resolve_tifa_paths(HERE.parent, os.environ, sys.platform, ai_root=ai)
    if tifa["model"].is_file() or tifa["repo"].is_dir():
        rep.ok("TIFA（可选）", _fmt(tifa["model"] if tifa["model"].is_file() else tifa["repo"]))
    else:
        rep.skip("TIFA（可选）", "未安装：只影响人声/伴奏分离相关的进阶功能")


def _p2j_source(src: str) -> str:
    return {"settings": "设置文件", "env": "环境变量", "auto": "自动探测"}.get(src, src or "未配置")


def check_piano2jp(rep: Report, root: Path) -> None:
    """纯钢琴双手谱环境（可选）：设置文件 > 环境变量 > 自动探测，与 server 同一套解析。"""
    rep.section = "纯钢琴双手谱环境（可选）"
    settings = p2jcfg.read_settings_file(root / ".settings.json")
    res = p2jcfg.resolve_piano2jp(settings=settings, environ=os.environ, platform=sys.platform)
    if res["py_source"] == "unset" and res["pm2s_repo_source"] == "unset":
        rep.skip("纯钢琴双手谱环境", "未配置（仅影响网页「纯钢琴双手谱」转写）",
                 "可在设置页填写，或用 install --piano2jp-py / --piano2jp-pm2s，"
                 "或设 PIANO2JP_PY / PIANO2JP_PM2S_REPO")
        return

    py = res["py_path"]
    if py is not None:
        names = ("transkun", "numpy", "mido", "pretty_midi")
        code = ("import importlib.util as u, json; "
                f"print(json.dumps({{m: bool(u.find_spec(m)) for m in {names!r}}}))")
        probe_env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8",
                         PYTHONDONTWRITEBYTECODE="1")
        try:
            r = subprocess.run([str(py), "-c", code], capture_output=True, timeout=30,
                               env=probe_env)
            if r.returncode != 0:
                rep.warn("纯钢琴 Python 环境", f"{py}（{_p2j_source(res['py_source'])}）无法运行："
                         + (_tail(_dec(r.stderr)) or f"rc={r.returncode}"),
                         "确认 PIANO2JP_PY 指向可用解释器，重新安装 transkun")
            else:
                out = _dec(r.stdout).strip().splitlines()
                mods = json.loads(out[-1]) if out else {}
                missing = [n for n in names if not mods.get(n)]
                if missing:
                    rep.warn("纯钢琴 Python 环境",
                             f"{py}（{_p2j_source(res['py_source'])}）缺少模块："
                             + ", ".join(missing),
                             "在该解释器里安装 transkun（以及 numpy / mido / pretty_midi）")
                else:
                    rep.ok("纯钢琴 Python 环境",
                           f"{py}（{_p2j_source(res['py_source'])}）· transkun / numpy / mido / pretty_midi 可导入")
        except Exception as e:  # noqa: BLE001 只读探测
            rep.warn("纯钢琴 Python 环境", f"{py} 探测失败：{e}",
                     "确认解释器未被删除，或改设 PIANO2JP_PY")
    else:
        rep.warn("纯钢琴 Python 解释器", res["py_error"] or "未配置",
                 "在设置页填写，或用 install --piano2jp-py，或设 PIANO2JP_PY")

    if res["pm2s_repo_path"] is not None:
        rep.ok("纯钢琴 PM2S 仓库",
               f"{res['pm2s_repo_path']}（{_p2j_source(res['pm2s_repo_source'])}）")
    elif res["pm2s_repo"]:
        rep.warn("纯钢琴 PM2S 仓库", res["pm2s_repo_error"] or "路径无效",
                 "在设置页填写包含 pm2s/ 的 PM2S 目录，或用 install --piano2jp-pm2s，"
                 "或设 PIANO2JP_PM2S_REPO")
    elif py is not None:
        rep.warn("纯钢琴 PM2S 仓库", "未找到 PM2S 仓库",
                 "在设置页填写包含 pm2s/ 的 PM2S 目录，或用 install --piano2jp-pm2s，"
                 "或设 PIANO2JP_PM2S_REPO")
    else:
        rep.skip("纯钢琴 PM2S 仓库", "未配置")


def check_hf(rep: Report) -> None:
    rep.section = "HuggingFace 边界"
    hub = _hf_hub_cache()
    rep.ok("HF_HUB_CACHE", _fmt(hub) + f"（{'存在' if _exists_dir(hub) else '不存在'}）")
    endpoint = (os.environ.get("HF_ENDPOINT") or "").strip()
    rep.ok("HF_ENDPOINT", endpoint or "默认 https://huggingface.co")
    offline = (os.environ.get("HF_HUB_OFFLINE") or "").strip()
    rep.ok("HF_HUB_OFFLINE", offline or "未设置（有本地快照时会自动打开）")
    snap = _hf_snapshot()
    if snap:
        rep.ok("默认权重快照", f"{DEFAULT_REPO} → {snap}")
    else:
        rep.warn("默认权重快照", f"HF 缓存里没有 {DEFAULT_REPO}",
                 "首次转写需要联网；离线部署可先跑一次在线转写暖缓存，或设 REFINED_MODEL 指本地目录")
    if os.environ.get("HF_TOKEN"):
        rep.ok("HF_TOKEN", "已设置（不显示内容）")


def _port_hint_file() -> "tuple[Path, str]":
    """.port 的位置：RUNTIME_HOME 优先，E3 之前的代码目录位置只读回退。"""
    runtime, _ = pcfg.resolve_home(pcfg.Home.RUNTIME)
    for p, tag in ((runtime / ".port", "runtime"), (HERE / ".port", "legacy")):
        try:
            if p.is_file():
                return p, tag
        except OSError:
            pass
    return runtime / ".port", "runtime"


def check_port(rep: Report, port: int) -> None:
    rep.section = "端口与服务"
    import pick_port
    import server_probe

    dot, tag = _port_hint_file()
    if dot.is_file():
        try:
            rep.ok(".port", dot.read_text(encoding="utf-8").strip() + f"（{tag}）")
        except OSError:
            pass
    else:
        rep.skip(".port", f"{dot} 尚未生成（服务启动后写入）")
    if pick_port.bindable(port):
        rep.ok(f"端口 {port} 可绑定", "当前空闲")
    state, body = server_probe.probe(port)
    if state == "OURS":
        rep.ok(f"端口 {port} 上的服务", f"是本服务（pid {body.get('pid')}）")
    elif state == "OTHER":
        rep.warn(f"端口 {port} 被别的程序占用", "换端口启动，或用 /api/restart 前先确认",
                 f"python pick_port.py {port} 可找一个真能绑上的端口")
    else:
        rep.skip(f"端口 {port} 上的服务", "没有服务在跑（doctor 不启动服务）",
                 "启动：start-score-browser.cmd / .sh")


def check_native_pick(rep: Report) -> None:
    rep.section = "本机选择后端"
    try:
        import native_pick
    except Exception as e:                            # noqa: BLE001
        rep.skip("native_pick 模块", f"无法导入：{e}")
        return
    try:
        backends = native_pick._backends()
    except Exception:                                 # noqa: BLE001
        backends = []
    avail = False
    try:
        avail = native_pick.available()
    except Exception:                                 # noqa: BLE001
        avail = False
    if avail:
        rep.ok("系统选择对话框", "可用 · 后端：" + (", ".join(backends) or "未知"))
    else:
        rep.warn("系统选择对话框", "不可用（无交互桌面或缺后端）" + (" · 后端：" + ", ".join(backends) if backends else ""),
                 "无桌面的服务器上改为直接写 allowed_roots.txt 或设 JP_ALLOWED_ROOTS")


def build_report(port: "int | None" = None) -> Report:
    rep = Report()
    root, info = pcfg.effective_data_root(here=HERE)
    try:
        if port is not None:
            port = int(port)
        else:
            dot, _tag = _port_hint_file()
            port = int(dot.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        port = 8317
    check_env(rep, Path(root), info)
    check_auth(rep)
    check_runtime(rep)
    check_piano2jp(rep, Path(root))
    check_hf(rep)
    check_port(rep, port)
    check_native_pick(rep)
    return rep


def print_report(rep: Report) -> None:
    mark = {OK: "[ ok ]", WARN: "[warn]", FAIL: "[fail]", SKIP: "[skip]"}
    last = None
    for it in rep.items:
        if it["section"] != last:
            last = it["section"]
            print(f"\n== {last} ==")
        line = f"{mark[it['status']]} {it['name']}"
        if it["detail"]:
            line += f"：{it['detail']}"
        print(line)
        if it["hint"] and it["status"] in (WARN, FAIL):
            print(f"        → {it['hint']}")
    c = rep.counts()
    print(f"\n合计：{c[OK]} 通过 · {c[WARN]} 提醒 · {c[FAIL]} 失败 · {c[SKIP]} 跳过")
    if c[FAIL]:
        print("有失败项：按上面的 → 提示处理后重跑；doctor 本身不会改任何东西。")
    elif c[WARN]:
        print("没有阻塞项；提醒项多数是「可选能力未装」或「首次运行会下载」。")
    else:
        print("全部通过。")


def main(argv: list[str]) -> int:
    as_json = "--json" in argv
    port = None
    if "--port" in argv:
        i = argv.index("--port")
        if i + 1 < len(argv):
            try:
                port = int(argv[i + 1])
            except ValueError:
                port = None
    rep = build_report(port)
    if as_json:
        c = rep.counts()
        print(json.dumps({"ok": c[FAIL] == 0, "counts": c, "items": rep.items},
                         ensure_ascii=False, indent=2))
    else:
        print_report(rep)
    return 1 if rep.counts()[FAIL] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
