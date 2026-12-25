#!/usr/bin/env python3
"""纯钢琴双手谱环境配置解析（PIANO2JP_PY / PIANO2JP_PM2S_REPO）。

server、doctor 与安装器共用同一套优先级与校验：

1. 网页设置文件 ``<数据根>/.settings.json`` 里的 ``piano2jp_py`` /
   ``piano2jp_pm2s_repo``；
2. 环境变量 ``PIANO2JP_PY`` / ``PIANO2JP_PM2S_REPO``（兼容旧别名 ``PM2S_REPO``）；
3. 自动探测：运行时根下的 ``piano2jp-venv`` / ``piano2jp/venv``，以及解释器旁边
   最多四级目录内的 ``PM2S/`` 仓库。

本模块只依赖标准库；不 import server，doctor 只读调用也不会写文件（保存函数只在
安装器或设置接口显式调用时写盘）。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import paths_config as pcfg

PY_ENV = "PIANO2JP_PY"
PM2S_ENV = "PIANO2JP_PM2S_REPO"
PM2S_ALIAS_ENV = "PM2S_REPO"
DEVICE_ENV = "PIANO2JP_DEVICE"

SETTING_PY = "piano2jp_py"
SETTING_PM2S = "piano2jp_pm2s_repo"


def _clean(value) -> str:
    return str(value or "").strip()


def _settings_dict(path: "Path | str | None") -> dict:
    if not path:
        return {}
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def read_settings_file(path: "Path | str | None") -> dict:
    """只读读取设置文件里的纯钢琴环境两项；坏文件 / 非字符串视为未设置。"""
    raw = _settings_dict(path)
    out: dict = {}
    for key in (SETTING_PY, SETTING_PM2S):
        v = raw.get(key)
        if isinstance(v, str) and v.strip():
            out[key] = v.strip()
    return out


def validate_py_path(raw: str) -> str:
    """校验 Python 解释器路径；合法返回空串，否则返回给用户看的错误。"""
    p = Path(_clean(raw)).expanduser()
    if not p.is_file():
        return f"纯钢琴双手谱 Python 解释器不存在：{p}"
    return ""


def validate_pm2s_repo(raw: str) -> str:
    """校验 PM2S 仓库（必须包含 pm2s/ 目录）；合法返回空串。"""
    p = Path(_clean(raw)).expanduser()
    if not (p / "pm2s").is_dir():
        return f"PM2S 仓库无效（缺少 pm2s/ 目录）：{p}"
    return ""


def _runtime_root(environ: dict, platform: str | None) -> Path:
    return pcfg.resolve_home(pcfg.Home.RUNTIME, environ=environ,
                             platform=platform or sys.platform)[0]


def _auto_py(runtime_root: Path, platform: str | None) -> "Path | None":
    is_win = pcfg.is_windows_platform(platform)
    rel = Path("Scripts/python.exe") if is_win else Path("bin/python")
    for cand in (runtime_root / "piano2jp-venv" / rel,
                 runtime_root / "piano2jp" / "venv" / rel):
        if cand.is_file():
            return cand
    return None


def _auto_pm2s(py: Path) -> "Path | None":
    # 典型实验布局：<实验目录>/.venv/Scripts/python.exe 与 <实验目录>/PM2S 平级
    try:
        parents = list(py.resolve().parents)[:4]
    except (OSError, RuntimeError):
        parents = list(py.parents)[:4]
    for parent in parents:
        cand = parent / "PM2S"
        if (cand / "pm2s").is_dir():
            return cand
    return None


def resolve_piano2jp(settings: "dict | None" = None, environ: "dict | None" = None,
                     platform: "str | None" = None,
                     runtime_root: "Path | str | None" = None) -> dict:
    """解析当前生效的纯钢琴环境。

    返回 ``py`` / ``pm2s_repo`` 为当前显示值（显式配置原样保留，自动探测为找到的
    路径，未配置为空串）；``*_path`` 仅在路径实际有效时为 Path；``*_error`` 在显式
    配置了无效路径时说明原因；``*_source`` 取 settings / env / auto / unset。
    """
    env = os.environ if environ is None else environ
    s = settings if isinstance(settings, dict) else {}
    p = sys.platform if platform is None else platform
    runtime = Path(runtime_root) if runtime_root is not None else _runtime_root(env, p)

    py_setting = _clean(s.get(SETTING_PY))
    py_env = _clean(env.get(PY_ENV))
    if py_setting:
        py_value, py_source = py_setting, "settings"
    elif py_env:
        py_value, py_source = py_env, "env"
    else:
        auto_py = _auto_py(runtime, p)
        py_value, py_source = (str(auto_py), "auto") if auto_py else ("", "unset")

    py_path: "Path | None" = None
    py_error = ""
    if py_value:
        py_path = Path(py_value).expanduser()
        if not py_path.is_file():
            py_error = f"纯钢琴双手谱 Python 解释器不存在：{py_path}"
            py_path = None

    pm_setting = _clean(s.get(SETTING_PM2S))
    pm_env = _clean(env.get(PM2S_ENV)) or _clean(env.get(PM2S_ALIAS_ENV))
    if pm_setting:
        pm_value, pm_source = pm_setting, "settings"
    elif pm_env:
        pm_value, pm_source = pm_env, "env"
    else:
        auto_pm = _auto_pm2s(py_path) if py_path is not None else None
        pm_value, pm_source = (str(auto_pm), "auto") if auto_pm else ("", "unset")

    pm_path: "Path | None" = None
    pm_error = ""
    if pm_value:
        pm_path = Path(pm_value).expanduser()
        if not (pm_path / "pm2s").is_dir():
            pm_error = f"PM2S 仓库无效（缺少 pm2s/ 目录）：{pm_path}"
            pm_path = None

    return {
        "py": py_value,
        "py_path": py_path,
        "py_source": py_source,
        "py_error": py_error,
        "pm2s_repo": pm_value,
        "pm2s_repo_path": pm_path,
        "pm2s_repo_source": pm_source,
        "pm2s_repo_error": pm_error,
        "device": _clean(env.get(DEVICE_ENV)) or "cpu",
        "ready": bool(py_path is not None and pm_path is not None),
    }


def update_settings_file(path: "Path | str", *, py: "str | None" = None,
                         pm2s_repo: "str | None" = None) -> dict:
    """把显式给出的纯钢琴配置合并进设置文件（保留其它键）；空串表示删除该键。"""
    target = Path(path)
    data = _settings_dict(target)
    if py is not None:
        v = _clean(py)
        if v:
            err = validate_py_path(v)
            if err:
                raise ValueError(err)
            data[SETTING_PY] = v
        else:
            data.pop(SETTING_PY, None)
    if pm2s_repo is not None:
        v = _clean(pm2s_repo)
        if v:
            err = validate_pm2s_repo(v)
            if err:
                raise ValueError(err)
            data[SETTING_PM2S] = v
        else:
            data.pop(SETTING_PM2S, None)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, target)
    return data


def describe_lines(res: dict) -> list[str]:
    """安装器用 ASCII ``key=value`` 行，避免 Windows cmd 代码页问题。"""
    return [
        f"py={res.get('py', '')}",
        f"py_source={res.get('py_source', '')}",
        f"pm2s={res.get('pm2s_repo', '')}",
        f"pm2s_source={res.get('pm2s_repo_source', '')}",
        f"ready={1 if res.get('ready') else 0}",
        f"py_error={res.get('py_error', '')}",
        f"pm2s_error={res.get('pm2s_repo_error', '')}",
    ]


def main(argv: "list[str] | None" = None) -> int:
    ap = argparse.ArgumentParser(description="纯钢琴双手谱环境配置")
    ap.add_argument("--settings-file", default="", help="数据根下的 .settings.json")
    ap.add_argument("--py", default=None, help="写入 PIANO2JP_PY / settings.piano2jp_py")
    ap.add_argument("--pm2s-repo", default=None, help="写入 PIANO2JP_PM2S_REPO / settings.piano2jp_pm2s_repo")
    ap.add_argument("--save-settings", action="store_true", help="把 --py / --pm2s-repo 合并进设置文件")
    ap.add_argument("--describe", action="store_true", help="打印解析结果（ASCII key=value 行）")
    args = ap.parse_args(argv)

    settings_path = Path(args.settings_file).expanduser() if args.settings_file else None
    if args.save_settings:
        if settings_path is None:
            print("缺少 --settings-file", file=sys.stderr)
            return 2
        try:
            update_settings_file(settings_path, py=args.py, pm2s_repo=args.pm2s_repo)
        except Exception as exc:  # noqa: BLE001 命令行直接报给安装器
            print(str(exc), file=sys.stderr)
            return 1
    if args.describe:
        settings = read_settings_file(settings_path)
        res = resolve_piano2jp(settings=settings, environ=os.environ, platform=sys.platform)
        for line in describe_lines(res):
            print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())