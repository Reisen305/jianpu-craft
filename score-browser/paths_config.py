#!/usr/bin/env python3
"""Jianpu Craft 路径 / 目录 / 环境解析（可移植性配置 E1a：纯函数层）。

本模块只做**无副作用的解析与默认值计算**，标准库实现，不 import server，
也不被 server.py / audio/*.py 在 E1a 阶段接入，因此：

- 不改变任何当前实际生效的路径、默认根或授权行为（在线服务仍用 server.py 内常量）；
- 不移动 ``allowed_roots.txt``（固定授权文件的实际读写迁移属于 E3）；
- 目标 OS 标准目录（XDG / Windows APPDATA·LOCALAPPDATA / macOS）是**提案中的
  新可移植默认**，当前在线行为仍以“遗留布局” ``SHEET2JP_AI_ROOT`` 推导为准，
  直到 E1b（接入、行为保持）/ E1c（切换新默认 + 兼容提示）才启用。

设计依据：docs/portability-config.md §4.1 / §4.2 / §5 / §6（E1a）。

目录生命周期（七类，不要混为一个“总根”）：
- APP      只读代码 / 随仓资产；
- DATA     用户歌曲与服务状态（ROOT：audio_sources、board、uploads、日志、备份）；
- CONFIG   可同步的普通小文本偏好；
- STATE    设备本地、**不随漫游同步**的授权 / 安全状态（allowed_roots 等）；
- RUNTIME  外部代码副本与 venv / 解释器；
- MODELS   持久大权重；
- CACHE    可重新下载 / 生成的缓存（HF hub 等）。
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

# ---- 应用 / 目录命名 -------------------------------------------------------
APP_DIR_LINUX = "jianpu-craft"      # XDG 与 Linux 用户目录用小写 app id
APP_DIR_WIN_MAC = "JianpuCraft"     # Windows / macOS 的展示目录名

# ---- 环境变量名（集中常量，避免把子串误当独立开关） --------------------------
AI_ROOT_ENV = "SHEET2JP_AI_ROOT"
DATA_ROOT_ENV = "SHEETSAGE2_OUT_ROOT"
# 新统一“数据根”的项目命名空间变量（优先级 3，低于专用 SHEETSAGE2_OUT_ROOT=2）。
# 不用裸 DATA_HOME：太通用、易与其他工具或已有环境冲突，它也不是 XDG_DATA_HOME（后者只
# 决定 Linux OS 默认基目录 ~/.local/share）。后续 CONFIG/STATE/RUNTIME/MODELS/CACHE 等根
# 统一采用 JIANPU_<KIND>_HOME 命名（如 JIANPU_CONFIG_HOME、JIANPU_STATE_HOME），E3 启用。
# 兼容旧接口：SHEET2JP_AI_ROOT / SHEETSAGE2_OUT_ROOT / JP_ALLOWED_ROOTS 不改名、不做别名。
DATA_HOME_ENV = "JIANPU_DATA_HOME"
ALLOWED_ROOTS_ENV = "JP_ALLOWED_ROOTS"
# 注意：grep 里出现的 JP_AI_ROOT / AI_ROOT 多为 SHEET2JP_AI_ROOT 的子串；
# 历史与在线代码真正读取的安装根变量只有 SHEET2JP_AI_ROOT，没有独立 JP_AI_ROOT。
HF_HOME_ENV = "HF_HOME"
HF_HUB_CACHE_ENV = "HF_HUB_CACHE"
HF_ENDPOINT_ENV = "HF_ENDPOINT"
HF_OFFLINE_ENV = "HF_HUB_OFFLINE"

LINUX_MUSIC_MOUNT = Path("/mnt/music")  # 可选单机媒体约定；是否存在由调用方 is_dir 门控

# E1c 遗留聚合布局标记：只描述旧布局本身的路径片段，不写任何机器名或盘符——
# 它是给任意用户看的启动提示，不是开发机的自述。仅用于“兼容/迁移提示”，
# 不改变任何解析、授权或默认。
# 刻意不含 /mnt/music、音乐目录：媒体默认根是否完全改为显式授权是设计文档 §7 开放项 1，
# 拍板前其 is_dir 可选探测与 JP_ALLOWED_ROOTS/~/Music 行为保持不变，不预先标弃用。
LEGACY_LAYOUT_MARKERS = ("outputs/audio/sheetsage2",)


class Home:
    """用户目录类别（字符串常量，避免 Enum 在旧 Python 上的 str/format 差异）。"""
    APP = "app"
    DATA = "data"
    CONFIG = "config"
    STATE = "state"
    RUNTIME = "runtime"
    MODELS = "models"
    CACHE = "cache"


HOME_KINDS = (
    Home.APP, Home.DATA, Home.CONFIG, Home.STATE,
    Home.RUNTIME, Home.MODELS, Home.CACHE,
)

# 新统一目录根的显式覆盖变量（§4.2 优先级 3）。DATA 已由 E1c 接入，其余在 E3 接入：
# 同一个根「显式 env > 配置文件（未实现）> OS 默认」；旧聚合根不会反向覆盖这些新根。
HOME_ENV = {
    Home.DATA: DATA_HOME_ENV,
    Home.CONFIG: "JIANPU_CONFIG_HOME",
    Home.STATE: "JIANPU_STATE_HOME",
    Home.RUNTIME: "JIANPU_RUNTIME_HOME",
    Home.MODELS: "JIANPU_MODELS_HOME",
    Home.CACHE: "JIANPU_CACHE_HOME",
}


# ---- 平台 / 双系统音源栏 ---------------------------------------------------
def is_windows_platform(platform: str | None = None) -> bool:
    """与 server.IS_WIN = sys.platform == 'win32' 保持同一判定（E1a 不扩大到 cygwin）。"""
    p = sys.platform if platform is None else platform
    return p == "win32"


def os_key(is_win: bool) -> str:
    """audio_sources.json 双栏键：Windows 用 'win'，其余（Linux/WSL/macOS）用 'posix'。"""
    return "win" if is_win else "posix"


def select_source_path(entry, is_win: bool):
    """取音源登记当前平台那一栏；旧格式（纯字符串）原样返回。

    与 server.source_path / _OS_KEY 行为逐字对齐，供解析器统一与 E1b 接入：
    - dict：优先当前 OS 栏；该栏为空时回退第一个非空值（兼容只登记了另一栏的旧记录）；
    - 非 dict（老版本纯字符串 / None）：原样返回（None/空 -> ""）。
    """
    key = os_key(is_win)
    if isinstance(entry, dict):
        return entry.get(key) or next((v for v in entry.values() if v), "")
    return entry or ""


# ---- 小工具 ----------------------------------------------------------------
def first_present(*values):
    """按优先级返回第一个“有值”的项；字符串去空白，Path 视为有值。全空返回 None。"""
    for v in values:
        if v is None:
            continue
        if isinstance(v, Path):
            return v
        s = str(v).strip()
        if s:
            return s
    return None


def _xdg_dir_with_source(environ: dict, var: str, default_rel: str) -> "tuple[Path, str]":
    """XDG 基目录及其来源：``(path, var)``；var 为空串表示走 ``~/<default_rel>`` 兜底。"""
    v = environ.get(var)
    if v and os.path.isabs(v):
        return Path(v), var
    return Path.home() / default_rel, ""


def _xdg_dir(environ: dict, var: str, default_rel: str) -> Path:
    """XDG 基目录：仅当环境变量是绝对路径时采用，否则回退 ~/<default_rel>。"""
    return _xdg_dir_with_source(environ, var, default_rel)[0]


def user_music_dir(home: "Path | str | None" = None) -> Path:
    """跨平台用户音乐目录（在线默认媒体根之一；不含 /mnt/music 这类单机挂载）。"""
    base = Path.home() if home is None else Path(home)
    return base / "Music"


# ---- 目标可移植默认（提案；E1a 不接入在线服务，当前生效路径仍用 legacy_*） ----
def _linux_like_defaults(environ: dict, *, mac: bool) -> "tuple[dict[str, Path], dict[str, str]]":
    """返回 ``(homes, sources)``：sources 记录每个根由哪个 XDG 变量驱动，兜底为空串。"""
    if mac:
        lib = Path.home() / "Library"
        app_support = lib / "Application Support" / APP_DIR_WIN_MAC
        return {
            Home.CONFIG: app_support,
            Home.STATE: app_support / "state",
            Home.DATA: app_support / "data",
            Home.CACHE: lib / "Caches" / APP_DIR_WIN_MAC,
            Home.RUNTIME: app_support / "runtime",
            Home.MODELS: app_support / "models",
        }, {}
    data_home, data_var = _xdg_dir_with_source(environ, "XDG_DATA_HOME", ".local/share")
    config, config_var = _xdg_dir_with_source(environ, "XDG_CONFIG_HOME", ".config")
    state, state_var = _xdg_dir_with_source(environ, "XDG_STATE_HOME", ".local/state")
    cache, cache_var = _xdg_dir_with_source(environ, "XDG_CACHE_HOME", ".cache")
    homes = {
        Home.CONFIG: config / APP_DIR_LINUX,
        Home.STATE: state / APP_DIR_LINUX,
        Home.DATA: data_home / APP_DIR_LINUX,
        Home.CACHE: cache / APP_DIR_LINUX,
        Home.RUNTIME: data_home / APP_DIR_LINUX / "runtime",
        Home.MODELS: data_home / APP_DIR_LINUX / "models",
    }
    # RUNTIME / MODELS 挂在 DATA 下，来源同 XDG_DATA_HOME。
    sources = {
        Home.CONFIG: config_var, Home.STATE: state_var, Home.DATA: data_var,
        Home.CACHE: cache_var, Home.RUNTIME: data_var, Home.MODELS: data_var,
    }
    return homes, sources


def _linux_like_homes(environ: dict, *, mac: bool) -> dict[str, Path]:
    return _linux_like_defaults(environ, mac=mac)[0]


def _windows_homes(environ: dict) -> dict[str, Path]:
    # 漫游配置与本地非漫游数据分开：授权/状态/大缓存绝不放 %APPDATA%（可能随域漫游）。
    roaming = Path(environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming"))
    local = Path(environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
    return {
        Home.CONFIG: roaming / APP_DIR_WIN_MAC,
        Home.STATE: local / APP_DIR_WIN_MAC / "state",
        Home.DATA: local / APP_DIR_WIN_MAC / "data",
        Home.CACHE: local / APP_DIR_WIN_MAC / "cache",
        Home.RUNTIME: local / APP_DIR_WIN_MAC / "runtime",
        Home.MODELS: local / APP_DIR_WIN_MAC / "models",
    }


def default_homes(platform: "str | None" = None, environ: "dict | None" = None) -> dict[str, Path]:
    """按目标可移植布局计算六类用户目录（APP 为安装/代码目录，由调用方按 here 推导）。

    platform 取 sys.platform 风格（win32/darwin/linux...），None 用当前解释器；
    environ 默认 os.environ，测试可注入隔离映射。
    """
    p = sys.platform if platform is None else platform
    env = os.environ if environ is None else environ
    if p == "win32":
        return _windows_homes(env)
    if p == "darwin":
        return _linux_like_homes(env, mac=True)
    return _linux_like_homes(env, mac=False)


def resolve_home(kind: str, *, environ: "dict | None" = None,
                 platform: "str | None" = None) -> "tuple[Path, dict]":
    """单类目录根解析（§4.2：显式 JIANPU_<KIND>_HOME > OS 默认）。

    只处理「同一个根」的两级：专用功能变量（``SHEETSAGE2_OUT_ROOT`` / ``HF_HOME`` /
    ``REFINED_*`` / ``TIFA_*``）与新根互不代换，旧聚合根 ``SHEET2JP_AI_ROOT`` 也不移动
    CONFIG / STATE / RUNTIME / MODELS / CACHE。相对路径按当前工作目录解析（与 env 里写
    ``~/x`` 时 expanduser 的行为一致），不在这里做存在性/可写判定——那是 doctor 的事。

    返回 ``(path, info)``；info 含 ``source``、``default``（OS 默认值）与 ``env``（对应
    ``JIANPU_*`` 变量名）。``source`` 取三种值：``env:JIANPU_STATE_HOME``（显式覆盖）、
    ``xdg:XDG_STATE_HOME``（Linux 默认根由该 XDG 变量驱动）、``default``（其余兜底：
    Windows 的 APPDATA/LOCALAPPDATA 默认、macOS 的 ~/Library、Linux 的 ~/.local/* 等）。
    XDG 变量被采用时 info 另带 ``xdg`` 键，供设置页/doctor 一眼看出路径出处。
    """
    if kind == Home.APP:
        raise ValueError("APP_HOME 由安装目录推导，不走用户目录解析")
    env = os.environ if environ is None else environ
    p = sys.platform if platform is None else platform
    if p == "win32":
        defaults, xdg_sources = _windows_homes(env), {}
    else:
        defaults, xdg_sources = _linux_like_defaults(env, mac=(p == "darwin"))
    default = defaults.get(kind)
    if default is None:
        raise ValueError(f"未知目录类别：{kind}")
    name = HOME_ENV.get(kind)
    raw = (env.get(name) or "").strip() if name else ""
    if raw:
        return Path(raw).expanduser(), {"source": f"env:{name}", "default": Path(default), "env": name}
    xdg_var = xdg_sources.get(kind) or ""
    if xdg_var:
        return Path(default), {"source": f"xdg:{xdg_var}", "default": Path(default),
                               "env": name, "xdg": xdg_var}
    return Path(default), {"source": "default", "default": Path(default), "env": name}


def app_home(here: "Path | str") -> Path:
    """只读代码/随仓资产根：score-browser 的上一级（仓库根）。"""
    return Path(here).parent


# ---- 遗留 / 当前在线布局（E1b 接入时保持 server.py 现有推导，行为不变） --------
def detect_ai_root(app_root: "Path | str", environ: "dict | None" = None) -> "Path | None":
    """可识别的旧聚合安装/AI 根；不猜父目录，不是旧布局就返回 None。

    与 install.* / start-sheetsage2.* 共用同一判定：
    - 显式 ``SHEET2JP_AI_ROOT`` 永远优先（兼容代码与数据分盘）；
    - 否则只认 ``<AI>/tools/jianpu-craft`` 形状，并且至少有一个旧布局标记目录
      （``models/audio/sheetsage2-refined`` / ``outputs/audio/sheetsage2`` / ``vendor/TIFA``）。
    便携包的 ``app/``、任意目录 clone（如 ``D:/Projects/jianpu-craft``）都不会被误判成旧根。
    """
    env = os.environ if environ is None else environ
    raw = (env.get(AI_ROOT_ENV) or "").strip()
    if raw:
        return Path(raw)
    app = Path(app_root)
    if app.name.lower() != "jianpu-craft" or app.parent.name.lower() != "tools":
        return None
    ai = app.parent.parent
    if ((ai / "models" / "audio" / "sheetsage2-refined").exists()
            or (ai / "outputs" / "audio" / "sheetsage2").exists()
            or (ai / "vendor" / "TIFA").exists()):
        return ai
    return None


def detect_ai_root_from_audio(audio_file: "Path | str", environ: "dict | None" = None) -> "Path | None":
    """audio/*.py 入口（audio → 仓库根 → 上一级）对应的可识别旧 AI 根。"""
    return detect_ai_root(Path(audio_file).resolve().parent.parent, environ)


def legacy_ai_root(here: "Path | str", environ: "dict | None" = None) -> Path:
    """旧聚合安装/AI 根：$SHEET2JP_AI_ROOT 或 <repo>/../../.. （score-browser 上三级）。

    刻意不读 JP_AI_ROOT / AI_ROOT：它们是 SHEET2JP_AI_ROOT 的子串匹配，并非独立开关。
    这是历史纯函数（保留给旧调用与单测）；在线入口请用 detect_ai_root，避免误猜父目录。
    """
    env = os.environ if environ is None else environ
    return Path(env.get(AI_ROOT_ENV) or Path(here).parent.parent.parent)


# 内部别名：effective_data_root 的关键字参数名正好叫 legacy_ai_root，会遮蔽同名函数，
# 单独留一个引用给「调用方没给 legacy_ai_root、需要按 here 推导」的分支用。
_legacy_ai_root_fn = legacy_ai_root


def legacy_ai_root_from_audio(audio_file: "Path | str", environ: "dict | None" = None) -> Path:
    """audio/ 子进程入口（Refined/TIFA venv）的安装根推导。

    ``audio/<script>.py`` 上四级 = <AI>：audio → <repo>(jianpu-craft) → tools → <AI>。
    与 refined_meter.py / refined_transcribe.py 的
    ``Path(__file__).resolve().parents[3]``，以及 stem_voices.py 的
    ``TOOLS.parent.parent``（TOOLS=parents[1]）等价。``SHEET2JP_AI_ROOT`` 覆盖优先
    （代码与模型/产物装在不同盘时，正靠它把 <AI> 指过去）。

    注意：标准安装布局下传入路径词法即 <AI>；隔离单测应使用不存在的假根，避免
    WSL/Windows 目录联接（junction）被 ``resolve()`` 真实化后改变 parents 深度。
    """
    env = os.environ if environ is None else environ
    return Path(env.get(AI_ROOT_ENV) or Path(audio_file).resolve().parents[3])


def legacy_data_root(ai_root: "Path | str", environ: "dict | None" = None) -> Path:
    """当前歌曲/服务数据根 ROOT：$SHEETSAGE2_OUT_ROOT 或 <AI>/outputs/audio/sheetsage2。"""
    env = os.environ if environ is None else environ
    return Path(env.get(DATA_ROOT_ENV) or Path(ai_root) / "outputs" / "audio" / "sheetsage2")


def legacy_refined_root(ai_root: "Path | str") -> Path:
    return Path(ai_root) / "models" / "audio" / "sheetsage2-refined"


def legacy_refined_python(refined_root: "Path | str", is_win: bool) -> Path:
    exe = "python.exe" if is_win else "python"
    sub = "Scripts" if is_win else "bin"
    return Path(refined_root) / "venv" / sub / exe


def legacy_tifa_paths(ai_root: "Path | str") -> dict[str, Path]:
    ai = Path(ai_root)
    return {
        "repo": ai / "vendor" / "TIFA",
        "model": ai / "models" / "audio" / "TIFA" / "TIFA-1.0" / "model.pt",
        "venv": ai / "models" / "audio" / "TIFA" / "venv",
    }


def resolve_refined_root(app_root: "Path | str", environ: "dict | None" = None,
                         platform: "str | None" = None,
                         ai_root: "Path | str | None" = None) -> Path:
    """Refined 运行时根（与 E5 启动器/安装器同一优先级）。

    显式 ``REFINED_ROOT`` > 旧聚合 ``<AI>/models/audio/sheetsage2-refined``（仅显式或可识别旧布局）
    > ``JIANPU_RUNTIME_HOME`` > OS 默认 runtime（Windows ``%LOCALAPPDATA%\\JianpuCraft\\runtime``）。
    新布局下 Refined 代码在 ``<runtime>/SheetSage2-Refined``，venv 在 ``<runtime>/venv``。
    """
    env = os.environ if environ is None else environ
    raw = (env.get("REFINED_ROOT") or "").strip()
    if raw:
        return Path(raw)
    ai = Path(ai_root) if ai_root is not None else detect_ai_root(app_root, env)
    if ai is not None:
        return legacy_refined_root(ai)
    p = sys.platform if platform is None else platform
    return resolve_home(Home.RUNTIME, environ=env, platform=p)[0]


def resolve_refined_python(refined_root: "Path | str", is_win: bool,
                           environ: "dict | None" = None) -> Path:
    """Refined 解释器：显式 ``REFINED_PY`` > ``<refined_root>/venv/{Scripts|bin}/python``。"""
    env = os.environ if environ is None else environ
    raw = (env.get("REFINED_PY") or "").strip()
    if raw:
        return Path(raw)
    return legacy_refined_python(refined_root, is_win)


def resolve_tifa_paths(app_root: "Path | str", environ: "dict | None" = None,
                       platform: "str | None" = None,
                       ai_root: "Path | str | None" = None) -> dict[str, Path]:
    """TIFA 仓库 / 模型 / venv 路径（server、doctor、setup-tifa.cmd 同一套布局）。

    旧聚合根可用时沿用 ``<AI>/vendor/TIFA`` 与 ``<AI>/models/audio/TIFA/...``；新布局按生命周期拆分：
    - 仓库：``<RUNTIME_HOME>/TIFA``
    - venv：``<RUNTIME_HOME>/TIFA-venv``
    - 模型：``<MODELS_HOME>/TIFA/TIFA-1.0/model.pt``
    每项都可用同名环境变量 ``TIFA_REPO`` / ``TIFA_VENV`` / ``TIFA_MODEL`` 单独覆盖。
    """
    env = os.environ if environ is None else environ
    ai = Path(ai_root) if ai_root is not None else detect_ai_root(app_root, env)
    if ai is not None:
        paths = legacy_tifa_paths(ai)
    else:
        p = sys.platform if platform is None else platform
        runtime = resolve_home(Home.RUNTIME, environ=env, platform=p)[0]
        models = resolve_home(Home.MODELS, environ=env, platform=p)[0]
        paths = {
            "repo": runtime / "TIFA",
            "model": models / "TIFA" / "TIFA-1.0" / "model.pt",
            "venv": runtime / "TIFA-venv",
        }
    for key, env_name in (("repo", "TIFA_REPO"), ("model", "TIFA_MODEL"), ("venv", "TIFA_VENV")):
        raw = (env.get(env_name) or "").strip()
        if raw:
            paths[key] = Path(raw)
    return paths


def legacy_fixed_roots_file(here: "Path | str") -> Path:
    """固定授权根文件的当前位置（E1a/E1b 不搬迁；E3 才迁到 STATE_HOME）。"""
    return Path(here) / "allowed_roots.txt"


# ---- §4.2 数据根统一优先级（目标契约；E1c 起在线采用，E1a 仅提供并测试） --------
def resolve_data_root(*, cli_data_root=None, sheetsage2_out_root=None,
                      data_home=None, legacy_ai_root=None,
                      os_default_data_home=None):
    """歌曲/服务数据根的五级优先级（高 -> 低）：

    1. CLI/一次性显式参数（仅提供该参数的入口；当前数据根无 CLI，预留）；
    2. 专用遗留功能变量 SHEETSAGE2_OUT_ROOT（窄语义：歌曲/服务数据根）；
    3. 新统一配置 JIANPU_DATA_HOME（纯函数参数名 data_home；env 或未来配置文件，同根显式 env 优先于配置文件）；
    4. SHEET2JP_AI_ROOT 遗留聚合布局下的 outputs/audio/sheetsage2 回退；
    5. OS 标准默认数据目录。

    旧聚合根不会反向覆盖更具体的 SHEETSAGE2_OUT_ROOT / DATA_HOME；
    SHEETSAGE2_OUT_ROOT 也不移动 CONFIG/STATE/RUNTIME/MODELS/CACHE。
    """
    legacy_out = (Path(legacy_ai_root) / "outputs" / "audio" / "sheetsage2") if legacy_ai_root else None
    return first_present(
        cli_data_root,
        sheetsage2_out_root,
        data_home,
        legacy_out,
        os_default_data_home,
    )


def detect_legacy_markers(*parts) -> "list[str]":
    """在路径 / environ 值里找旧聚合布局片段（仅用于启动提示，纯字符串、无副作用）。

    入参可混 Path / str / dict（dict 取其 value，如 environ）。返回命中的展示标记并去重。
    判定依据是布局形状（``outputs/audio/sheetsage2``），不是某台机器的绝对路径，
    因此对任何用户的旧布局都成立。
    刻意不检测 /mnt/music、音乐目录：媒体默认根是否改为完全显式授权是 §7 开放项 1，
    在产品拍板前不把可选媒体探测标成弃用。
    """
    blob_parts = []
    for x in parts:
        if x is None:
            continue
        if isinstance(x, dict):
            blob_parts.extend(str(v) for v in x.values() if v)
        else:
            blob_parts.append(str(x))
    blob = "\n".join(blob_parts).replace("\\", "/").lower()
    found: list[str] = []
    for display in LEGACY_LAYOUT_MARKERS:
        if display.replace("\\", "/").lower() in blob and display not in found:
            found.append(display)
    return found


def effective_data_root(*, environ=None, platform=None, here=None,
                        cli_data_root=None, data_home=None,
                        legacy_ai_root=None, legacy_anchor_external=None,
                        legacy_data_exists=None, os_default_data_home=None):
    """E1c 在线数据根：§4.2 五级优先级 + 遗留布局“外部显式或磁盘存在才回退”。

    与纯优先级原语 resolve_data_root 的差别：旧 ``<AI>/outputs/audio/sheetsage2``
    （优先级 4）只在以下任一情况作为候选，避免全新公开安装在只读安装目录下得到一个
    不存在也不可写的 ``<AI>/outputs``：

    - 外部（启动脚本 / shell，且在 server 的 setdefault 之前）显式设置了 SHEET2JP_AI_ROOT；
    - 磁盘上确实检测到旧 outputs/audio/sheetsage2 数据目录。

    两者都不满足、且无 CLI / SHEETSAGE2_OUT_ROOT / JIANPU_DATA_HOME 显式指定时，落到 OS 用户
    数据目录（优先级 5，default_homes 的 DATA）。

    返回 ``(root: Path, info: dict)``；info["notices"] 为启动兼容/迁移提示（只提示，
    不自动搬数据、不删源）。不移动 allowed_roots.txt（E3），不改授权 / Grant / 双栏语义。
    """
    env = os.environ if environ is None else environ
    p = sys.platform if platform is None else platform

    ai = Path(legacy_ai_root) if legacy_ai_root else None
    if ai is None and here is not None:
        ai = detect_ai_root(Path(here).parent, env)
    legacy_out = (ai / "outputs" / "audio" / "sheetsage2") if ai is not None else None

    # server 会 setdefault SHEET2JP_AI_ROOT；调用方必须在那之前捕获外部是否显式给过，
    # 并通过 legacy_anchor_external 传入；None（独立调用/测试）时退回读当前 env。
    legacy_explicit = (
        legacy_anchor_external if legacy_anchor_external is not None
        else bool((env.get(AI_ROOT_ENV) or "").strip())
    )
    if legacy_data_exists is None:
        legacy_data_exists = bool(legacy_out is not None and legacy_out.is_dir())
    legacy_available = bool(legacy_out is not None) and (legacy_explicit or legacy_data_exists)

    dh = data_home if data_home is not None else env.get(DATA_HOME_ENV)
    sheets = env.get(DATA_ROOT_ENV)
    os_default = os_default_data_home or default_homes(p, env).get(Home.DATA)

    root = resolve_data_root(
        cli_data_root=cli_data_root,
        sheetsage2_out_root=sheets,
        data_home=dh,
        legacy_ai_root=(ai if legacy_available else None),
        os_default_data_home=os_default,
    )

    if first_present(cli_data_root):
        source = "cli"
    elif first_present(sheets):
        source = "sheetsage2_out_root"
    elif first_present(dh):
        source = "data_home"
    elif legacy_available:
        source = "legacy"
    else:
        source = "os_default"

    # 只扫描数据/AI 根相关路径与变量，不把 JP_ALLOWED_ROOTS 媒体授权根、HF_* 缓存变量
    # 混进“数据根遗留”提示（媒体探测/授权根收窄是独立开放项）。
    markers = detect_legacy_markers(ai, root, env.get(AI_ROOT_ENV), sheets, dh)
    root_norm = str(root).replace("\\", "/").lower()
    looks_legacy_outputs = LEGACY_LAYOUT_MARKERS[0] in root_norm

    notices: list[str] = []
    if source == "os_default":
        notices.append(
            f"未检测到旧数据布局，使用用户数据目录：{root}"
            f"（可用 {DATA_HOME_ENV} 或 {DATA_ROOT_ENV} 覆盖）。"
        )
    else:
        # 只有实际选中的数据根本身落在旧聚合 / outputs 布局（自动遗留回退，或显式变量恰好
        # 指向旧 outputs）才提示兼容；高优先级显式根指向新/自定义位置时不谎报遗留，即使
        # SHEET2JP_AI_ROOT 仍作为模型/运行时锚点存在（那是 E3/doctor 的运行时范畴）。
        legacy_data_selected = source == "legacy" or looks_legacy_outputs
        if legacy_data_selected:
            bits = []
            if source == "sheetsage2_out_root":
                bits.append(f"{DATA_ROOT_ENV} 指向旧布局数据目录 {root}")
            elif legacy_explicit and ai is not None:
                bits.append(f"外部设置了 {AI_ROOT_ENV}={ai}")
            if (source == "legacy" and legacy_data_exists and not legacy_explicit
                    and legacy_out is not None):
                bits.append(f"检测到旧数据目录 {legacy_out}")
            head = "；".join(b for b in bits if b) or "检测到旧数据布局"
            notices.append(
                f"{head}。这是旧聚合布局的兼容回退，当前版本继续完全支持，可照常使用、无需立即迁移；"
                f"不会自动移动、复制或删除数据。"
                f"如以后想改用用户级数据目录，可设置 {DATA_HOME_ENV}（新统一数据根，优先级 3）"
                f"或 {DATA_ROOT_ENV}（歌曲/服务数据根，优先级 2）显式指定。"
            )

    info = {
        "source": source,
        "notices": notices,
        "markers": markers,
        "legacy_explicit": bool(legacy_explicit),
        "legacy_on_disk": bool(legacy_data_exists),
        "legacy_available": legacy_available,
        "legacy_out": legacy_out,
        "os_default": Path(os_default) if os_default is not None else None,
        "ai_root": ai,
    }
    return Path(root), info
