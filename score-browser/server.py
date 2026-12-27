#!/usr/bin/env python3
"""简谱产物浏览服务器 —— 给 sheet2jp 的转写产物做一个本地网页前端。

只用 Python 标准库，无任何依赖；Linux / Windows 通用。

    python server.py [端口]      # 默认 8317，然后打开 http://127.0.0.1:8317

产物根目录按本文件位置推导：<AI>/outputs/audio/sheetsage2（可用环境变量
SHEETSAGE2_OUT_ROOT 覆盖）。目录约定与启动器一致。
"""
import hashlib
import io
import json
import os
import re
import secrets
import string
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import zipfile
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, quote, unquote

import transcribe_monitor as trmon  # 开发者用转写序列监测（只读，不改队列）
import paths_config as pcfg  # E1b：路径/平台/双栏解析统一到纯函数层（行为保持，E1a 新增）
import piano2jp_config as p2jcfg  # 纯钢琴双手谱环境（设置文件 / 环境变量 / 自动探测）
from node_runtime import node_bin  # node 查找统一放在支持 JIANPU_NODE/常见安装位置的模块里

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
# 新版前端（Svelte + Vite）构建产物，由 /next/ 同源只读托管；根路径默认跳转到新版，旧前端保留在 /legacy/。
NEXT_STATIC = STATIC / "next"
NEXT_MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
}
# jpfun 装在 sheet2jp；compile.mjs 以它为 cwd 运行
SHEET2JP = HERE.parent / "sheet2jp"
# 安装根：只认显式 SHEET2JP_AI_ROOT 或可识别的旧 <AI>\tools\jianpu-craft 布局；
# 便携包 app\ 与任意目录 clone 不猜父目录（运行时走 JIANPU_RUNTIME_HOME / OS 默认）。
# 必须在下面 setdefault 之前捕获“外部是否显式给过聚合根”：否则本进程 setdefault 后，
# 全新安装也会在 os.environ 里出现 SHEET2JP_AI_ROOT，被遗留回退/提示误判成旧环境。
_ai_env_external = bool((os.environ.get("SHEET2JP_AI_ROOT") or "").strip())
AI_ROOT = pcfg.detect_ai_root(HERE.parent, os.environ)
if AI_ROOT is not None:
    # 让子进程（node 排谱、audio_check.py 等）也能按同一安装根找 venv / 模型
    os.environ.setdefault("SHEET2JP_AI_ROOT", str(AI_ROOT))
# E1c：数据根按 §4.2 优先级 + 遗留布局“外部显式或磁盘存在才回退”；旧 <AI>/outputs 仅在
# 外部 SHEET2JP_AI_ROOT 或确有旧数据目录时沿用，全新安装落到 OS 用户数据目录。不搬
# allowed_roots.txt（E3）、不自动迁移数据；提示在 __main__ 启动时打印（STARTUP_NOTICES）。
ROOT, _root_info = pcfg.effective_data_root(
    environ=os.environ, platform=sys.platform, here=HERE,
    legacy_ai_root=AI_ROOT, legacy_anchor_external=_ai_env_external,
)
STARTUP_NOTICES = list(_root_info.get("notices", []))
# ROOT 在进程生命周期内不变；realpath 只在启动算一次，别在每个 find_lrc / 请求里反复 resolve。
try:
    ROOT_REAL = ROOT.resolve()
except (OSError, ValueError, RuntimeError):
    ROOT_REAL = ROOT
# 试听音色采样（FluidR3 GM：钢琴 / 口琴），随五线谱渲染器一起搬来的那份
SOUNDFONTS = HERE.parent / "audio" / "SheetSage2" / "render_assets" / "soundfonts"
# 五线谱预览用的 abcjs（与 render_staff.py 同一份，已在仓库里）
ABCJS = HERE.parent / "audio" / "SheetSage2" / "render_assets" / "abcjs-basic-min.js"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8317

# 会渲染成谱面的子目录（含 svg/png 即认）；base-* 是旧引擎备份、notation 是模型中间产物
SKIP_PREFIX = ("base-", "notation")

# ---- 转写任务队列（同时只跑一个，其余排队；日志写产物根的隐藏文件）----
AUDIO_EXT = {".mp3", ".flac", ".wav", ".m4a", ".ogg", ".aac", ".opus", ".wma"}
# 「导入简谱」认的脚本扩展名；/api/browse 的 ext 参数只允许 audio ∪ 这两个
SCORE_SCRIPT_EXT = {".jp", ".jpfun"}
# /api/songfile 只读白名单：网页自检提示要展开 beat.lab 等文件的行上下文
SONGFILE_ALLOW = {"beat.lab", "downbeat.lab", "events.tsv"}
# 粘贴导入的脚本文本上限：整本谱也就几十 KB，留两个数量级余量，挡误贴二进制/整段网页
IMPORT_TEXT_MAX = 4 * 1024 * 1024
IS_WIN = pcfg.is_windows_platform()
TRANSCRIBE_SH = HERE.parent / "start-sheetsage2.sh"
TRANSCRIBE_CMD = HERE.parent / "start-sheetsage2.cmd"
JOBS: list[dict] = []  # {id, audio, flags, status: queued/running/done/failed, proc, log, out}
_job_seq = 0
# 一个任务 = 一整个 SheetSage2 进程，必须严格串行。HTTP 是多线程的：没有这把锁，
# 连点/脚本并发入队时两个线程会同时看到「空闲」，各 Popen 一次同一个任务——多出来的
# 进程没人 poll（变僵尸），但真在抢 CPU/GPU。RLock 是因为 _finalize 会回调 _start_next。
_Q_LOCK = threading.RLock()
# 分 stem 双声部：驱动脚本自带 GPU/CPU 选择，必须用带 torch 的那个环境跑。
# 默认用安装根下的 Refined venv；旧机器的 conda 环境 sheetsage2 仍自动识别，
# 想换解释器设 STEMS_PY。
STEMS_SH = HERE.parent / "audio" / "stem_voices.py"
STEM_SUFFIX = "·stem双声部"          # 分 stem 产物的条目名后缀（与 audio/stem_voices.py 对齐）
REFINED_ROOT = pcfg.resolve_refined_root(HERE.parent, os.environ, sys.platform, ai_root=AI_ROOT)
REFINED_PY = pcfg.resolve_refined_python(REFINED_ROOT, IS_WIN, os.environ)
# 子进程（转写/补和弦/生成题材/重切节奏）沿用服务端解析出的同一运行时根；
# 不把默认 REFINED_PY 写进环境：没有 venv 时子进程仍可按 REFINED_ROOT 找到 conda 解释器。
os.environ.setdefault("REFINED_ROOT", str(REFINED_ROOT))
# 和弦补跑：Tsumugi-Chords 读转写落盘的 beat/downbeat/key.lab，只重写这首歌的 chord.lab。
# 模型权重与解释器由启动器装（可选），没装时前端只报「跑不了」，不影响预览
CHORDS_SCRIPT = HERE.parent / "audio" / "chords_tsumugi.py"
CHORDS_MODEL = os.environ.get("TSUMUGI_MODEL", "anime-song/Tsumugi-Chords")
# 和弦与题材共用一把锁：连点会把模型压进同一块显存（题材还要再读一遍 2.9GB 编码器），
# 并发跑只会互相拖慢、第二个还白等几分钟。一次只跑一首。
_TSUMUGI_LOCK = threading.Lock()
# 题材标签补跑：Tsumugi-Genres 只要源音频，结果写 `<歌>/genres.json`。
GENRES_SCRIPT = HERE.parent / "audio" / "genres_tsumugi.py"
GENRES_MODEL = os.environ.get("TSUMUGI_GENRES_MODEL", "anime-song/Tsumugi-Genres")
# 「重切节奏」：用 SheetSage2-Refined 的 beat-v7u bar head 重切干净拍网格 + 逐小节拍号。
# 每次重切生成一个**独立版本目录**（`重切N/`，内含这一版自己的 beat/downbeat/meter.lab）
# 和两个**独立谱组**（`固定调简谱·重切N` / `首调简谱·重切N`）；原始谱组与歌曲根网格只读不改。
RECUT_METER_SCRIPT = HERE.parent / "audio" / "refined_meter.py"
_RECUT_LOCK = threading.Lock()
_RECUT_CUDA: dict[str, bool] = {}
# beat-v7u 在 CPU 上默认只用一个线程（实测 60s 音频 148s）；显式给线程数能快近 10 倍。
_RECUT_THREADS = max(1, min(16, os.cpu_count() or 4))
RECUT_VERSION_PREFIX = "重切"
_RECUT_METER_FILES = ("beat.lab", "downbeat.lab", "meter.lab")
_RECUT_GROUP_BASES = ("固定调简谱", "首调简谱")
# 重排要用的输入：lab 标注、歌词、转写元数据。只拷到版本目录，源目录一个字节都不动。
_RECUT_SNAPSHOT_GLOBS = ("*.lab", "*.lrc", "result.json")


def _first_file(*cands) -> Path:
    for c in cands:
        if c and Path(c).is_file():
            return Path(c)
    return Path(sys.executable)


STEMS_PY = _first_file(
    os.environ.get("STEMS_PY"),
    REFINED_PY,
    Path.home() / "miniconda3" / "envs" / "sheetsage2" / "bin" / "python",
    Path.home() / "anaconda3" / "envs" / "sheetsage2" / "bin" / "python",
)

# 歌曲名 → 源音频路径（转写完成自动记录；文件挪位置后可手动重新定位）
AUDIO_SRC = ROOT / "audio_sources.json"


def load_audio_sources() -> dict:
    try:
        return json.loads(AUDIO_SRC.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_audio_sources(m: dict) -> None:
    AUDIO_SRC.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")


def _audio_registry_version() -> str | None:
    """音源登记表的 SHA-256 版本标识；登记增删 / 重定位 / 换栏即变化。
    无法计算时返回 None：调用方必须拒绝签发和验证 registry_write Grant，不能拿空串当有效版本。"""
    try:
        raw = json.dumps(load_audio_sources(), sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()
    except Exception:
        return None


# ---- 工作区看板：歌曲状态 + 自建歌单 ----
# 只有显式动过的歌才落盘：没有标记＝待整理（inbox），所以存量 166 首不需要迁移。
# 文件里 status 只写 ready / archive 两个值；标回 inbox 等于把条目摘掉。
BOARD_FILE = ROOT / ".board.json"
_BOARD_LOCK = threading.Lock()
BOARD_STATUSES = ("inbox", "ready", "archive")


def _empty_board() -> dict:
    return {"status": {}, "lists": {}, "notes": {}, "info": {}}


def load_board() -> dict:
    try:
        b = json.loads(BOARD_FILE.read_text(encoding="utf-8"))
    except Exception:
        return _empty_board()
    if not isinstance(b, dict):
        return _empty_board()
    b.setdefault("status", {})
    b.setdefault("lists", {})
    b.setdefault("notes", {})
    if not isinstance(b.get("info"), dict):
        b["info"] = {}
    return b


def _save_board(b: dict) -> None:
    """原子落盘（临时文件 + replace），与队列同一套路：写一半不会把看板毁了"""
    tmp = BOARD_FILE.with_name(BOARD_FILE.name + ".tmp")
    tmp.write_text(json.dumps(b, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, BOARD_FILE)


def _bad_name(s: str) -> bool:
    """曲目录名/歌单名的公共守卫：空、带路径分隔、点开头点结尾都算不对"""
    s = str(s or "").strip()
    return (not s or s in (".", "..") or "/" in s or "\\" in s
            or any(ord(c) < 32 for c in s))


def _clean_song_info_text(value: object, limit: int = 200) -> str:
    """曲名 / 歌手展示文本：清掉控制字符与首尾空白，限长。"""
    s = re.sub(r"[\x00-\x1f\x7f]", " ", str(value or ""))
    return re.sub(r"\s+", " ", s).strip()[:limit]


def board_apply(body: dict) -> dict:
    """看板唯一的写入口：op 决定动哪一块，改完把整份 board 回给前端（前端不做乐观更新）。

    删歌或目录改名后留下的野条目不回收：视图计数一律按当前曲库过滤，
    多几条既不影响显示，也不值得为它做第二套真相。
    """
    op = str(body.get("op") or "")
    song = str(body.get("song") or "").strip()
    lst = str(body.get("list") or "").strip()[:60]
    with _BOARD_LOCK:
        b = load_board()
        if op == "status":
            status = str(body.get("status") or "")
            if _bad_name(song) or status not in BOARD_STATUSES:
                return {"ok": False, "error": f"参数不对：song={song[:40]!r} status={status!r}", "board": b}
            if status == "inbox":
                b["status"].pop(song, None)
            else:
                b["status"][song] = status
        elif op == "list-create":
            if _bad_name(lst):
                return {"ok": False, "error": "歌单名不对：不能带路径分隔符，也不能是纯点", "board": b}
            if lst in b["lists"]:
                return {"ok": False, "error": f"已经有这个歌单：{lst}", "board": b}
            b["lists"][lst] = []
        elif op == "list-rename":
            to = str(body.get("to") or "").strip()[:60]
            if _bad_name(lst) or _bad_name(to) or (to in b["lists"] and to != lst):
                return {"ok": False, "error": "改名参数不对", "board": b}
            b["lists"][to] = b["lists"].pop(lst, [])
        elif op == "list-delete":
            if _bad_name(lst):
                return {"ok": False, "error": "歌单名不对：不能带路径分隔符，也不能是纯点", "board": b}
            b["lists"].pop(lst, None)
        elif op == "list-toggle":
            if _bad_name(lst) or _bad_name(song):
                return {"ok": False, "error": "参数不对", "board": b}
            items = b["lists"].setdefault(lst, [])
            if song in items:
                items.remove(song)
            else:
                items.append(song)
        elif op == "note":
            # 备注跟着看板走（不进歌曲目录）：删歌后留的野条目跟状态/歌单一样不回收
            if _bad_name(song):
                return {"ok": False, "error": "参数不对", "board": b}
            text = str(body.get("text") or "").strip()
            notes = b.setdefault("notes", {})
            if text:
                notes[song] = text[:4000]
            else:
                notes.pop(song, None)      # 清空即删，别留空串让卡片一直挂徽章
        elif op == "song-info":
            # 手动覆盖展示用曲名 / 歌手（不影响目录名、音频文件标签与转写结果）
            if _bad_name(song):
                return {"ok": False, "error": "参数不对", "board": b}
            if not (ROOT / song).is_dir():
                return {"ok": False, "error": "这首歌已不在曲库里", "board": b}
            title = _clean_song_info_text(body.get("title"))
            if not title:
                return {"ok": False, "error": "曲名不能为空", "board": b}
            artist = _clean_song_info_text(body.get("artist"))
            b.setdefault("info", {})[song] = {"title": title, "artist": artist}
        else:
            return {"ok": False, "error": f"不支持的 op：{op}", "board": b}
        _save_board(b)
        return {"ok": True, "board": b}



# 产物根（含 audio_sources.json）是双系统共用的，同一个路径在另一套系统上根本不存在：
#   Linux  "/mnt/music/星愿.mp3"   Windows  "D:\\音乐\\星愿.mp3"
# 所以一条记录拆成 {"posix": ..., "win": ...} 两栏，各认各的，谁也不覆盖谁。
_OS_KEY = pcfg.os_key(IS_WIN)


def _looks_windows(p: str) -> bool:
    return bool(re.match(r"^[A-Za-z]:[\\/]", p or ""))


def source_path(entry) -> str:
    """取本机那一栏；旧格式（纯字符串）原样返回，老文件不用迁移也能读。

    双栏/回退/旧串逻辑统一在 paths_config.select_source_path（E1b 行为保持）。
    """
    return pcfg.select_source_path(entry, IS_WIN)


def audio_source_of(m: dict, name: str) -> str:
    return source_path(m.get(name)) if name else ""


def set_audio_source(m: dict, name: str, path: str) -> None:
    """只写本机那一栏，另一套系统记的路径原样保留；path 为空＝只清本机这条。"""
    cur = m.get(name)
    if isinstance(cur, dict):
        if path:
            cur[_OS_KEY] = path
        else:
            cur.pop(_OS_KEY, None)
        if cur:
            m[name] = cur
        else:
            m.pop(name, None)
        return
    keep = {}
    if isinstance(cur, str) and cur:
        keep["win" if _looks_windows(cur) else "posix"] = cur
    if path:
        keep[_OS_KEY] = path
    if keep:
        m[name] = keep
    else:
        m.pop(name, None)


# 源音频标签缓存：页面上的曲名/艺人优先跟「当前源音频」走——用「原曲定位」换了音源，
# 卡片/侧栏/编辑器标题也要跟着换。ffprobe 一次 0.02~0.45s，不能每个请求都对 100 首跑。
# 缓存按路径记 mtime+size，文件被替换/重新编码后自动重探。
AUDIO_TAGS = ROOT / ".audio-tags.json"
_TAGS_LOCK = threading.RLock()
_TAGS_CACHE: dict | None = None


def _load_tag_cache() -> dict:
    global _TAGS_CACHE
    if _TAGS_CACHE is None:
        try:
            data = json.loads(AUDIO_TAGS.read_text(encoding="utf-8"))
            items = data.get("items", {}) if isinstance(data, dict) else {}
            _TAGS_CACHE = items if isinstance(items, dict) else {}
        except Exception:
            _TAGS_CACHE = {}
    return _TAGS_CACHE


def _save_tag_cache(items: dict) -> None:
    # 产物根是双系统共用的，两边同时写也只丢这一次的探测结果，下次请求会补上
    try:
        tmp = AUDIO_TAGS.with_name(AUDIO_TAGS.name + ".tmp")
        tmp.write_text(json.dumps({"version": 1, "items": items},
                                  ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(AUDIO_TAGS)
    except OSError:
        pass


def _ffprobe_tags(path: str) -> dict:
    try:
        r = subprocess.run(["ffprobe", "-v", "quiet", "-show_entries",
                            "format_tags=title,artist", "-of", "json", path],
                           capture_output=True, text=True, timeout=15)
        if r.returncode != 0:
            return {}
        raw = json.loads(r.stdout or "{}").get("format", {}).get("tags") or {}
    except Exception:
        return {}
    tags = {str(k).lower(): str(v).strip() for k, v in raw.items()}
    return {k: tags[k] for k in ("title", "artist") if tags.get(k)}


def audio_tags_of(path: str) -> dict:
    """源音频内嵌的 title/artist；文件不在本机（另一套系统的路径）返回 {}。"""
    if not path:
        return {}
    try:
        st = Path(path).stat()
    except OSError:
        return {}
    key = os.path.normpath(path)
    with _TAGS_LOCK:
        ent = _load_tag_cache().get(key)
        if ent and ent.get("mtime") == st.st_mtime and ent.get("size") == st.st_size:
            return {k: ent[k] for k in ("title", "artist") if ent.get(k)}
    tags = _ffprobe_tags(path)  # 探测放到锁外，启动预热/并发请求不必互相排队
    with _TAGS_LOCK:
        items = _load_tag_cache()
        items[key] = {"mtime": st.st_mtime, "size": st.st_size,
                      "title": tags.get("title", ""), "artist": tags.get("artist", "")}
        _save_tag_cache(items)
    return tags


def warm_audio_tags() -> None:
    """起服务时后台把源音频标签补齐：另一套系统第一次跑或换了新音源时，
    首屏不必等几十次 ffprobe。"""
    try:
        sources = load_audio_sources()
    except Exception:
        return
    for p in {source_path(v) for v in sources.values()}:
        if p and Path(p).is_file():
            try:
                audio_tags_of(p)
            except Exception:
                pass


# 目录名 → 展示用短名。只在没有音频标签时兜底：
#   「03. 第四十四次落日」→「第四十四次落日」、「【洛天依原创】回音【PV付COP】 - 1.1(Av2711298,P1)」→「回音」
# 不做「歌手 - 歌名」切分：名字里谁是歌手谁是歌名得靠标签，没标签时切反了更糟
# 只拆【】分组（配音社/作者/PV付之类的标注）；（）里常在正经曲名里（VOCAL版、feat.、译名），
# 拆了反而把标题弄坏，只有明确的 Av 号（）才删
_BRACKET_RE = re.compile(r"【[^】]*】")
_AV_RE = re.compile(r"\s*[（(]\s*[Aa]v\d+[^)）]*[)）]")
_VERSION_TAIL_RE = re.compile(
    r"\s+[-–—]\s+\d+(?:\.\d+)?[^()（）]*?(?:[（(][Aa]v\d+[^)）]*[)）])?\s*$")
_TRACK_RE = re.compile(r"^\s*\d{1,3}(?:[-.]\d{1,3})?\s*[.、·]\s*|^\s*0\d\s+")
_PV_RE = re.compile(r"[\s\-–—_]*[（(]?PV(?:付)?[)）]?\s*$")


def pretty_song_name(name: str) -> str:
    s = name[:-len(STEM_SUFFIX)] if name.endswith(STEM_SUFFIX) else name
    s = _BRACKET_RE.sub("", s)
    s = _AV_RE.sub("", s)
    s = _VERSION_TAIL_RE.sub("", s)
    s = _PV_RE.sub("", s)
    s = _TRACK_RE.sub("", s)
    s = re.sub(r"\s+", " ", s).strip(" -–—_·、")
    return s or name


def split_artist_title(name: str) -> tuple[str, str]:
    """「艺人 - 歌名」→ (艺人, 歌名)，只在完全没有任何标签时兜底用。

    文件名习惯是「艺人 - 歌名」（音频没写 ID3 时目录名就是它），按第一个「 - 」切；
    有标签的谱子以标签为准，根本走不到这里，所以不会把「I've Dreamed Of You - Single Version」
    这种歌名自带短横的切坏。"""
    s = pretty_song_name(name)
    if " - " not in s:
        return "", s
    left, right = s.split(" - ", 1)
    left, right = left.strip(), right.strip()
    return (left, right) if left and right else ("", s)


MAX_HISTORY = 30  # 队列里保留多少条"已结束"记录；跑着和排队的不算在内

# ---- 队列落盘：服务重启、机器重启之后接着跑 ----
# 产物根是双系统共用的（Linux /mnt/music ↔ Windows D:\音乐），而一条任务里的音频路径、
# argv 只对发起它的那套系统有效，所以队列按本机系统分栏，互不覆盖。
QUEUE_DIR = ROOT / "transcribe-logs"
QUEUE_FILE = QUEUE_DIR / f"queue-{_OS_KEY}.json"
QUEUE_VERSION = 1
# 中断后自动重跑的次数上限：模型本身不支持半途续跑，只能整条从头再来；
# 试过一次还死（坏文件 / OOM / 驱动问题）就不再自动重试，留一条 failed 让人看。
MAX_AUTO_RESUME = 1

# 开发者用队列监测：只读 queue-*.json / job-*.log，记录状态变化与心跳；不参与调度。
# 想关掉设 JP_MONITOR_DISABLE=1；卡死判定阈值可用 JP_MONITOR_STALL_SEC 调整（默认 900s）。
MONITOR = trmon.TranscribeMonitor(
    QUEUE_DIR, _OS_KEY,
    stall_sec=float(os.environ.get("JP_MONITOR_STALL_SEC", "900")),
)


def _queue_record(j: dict) -> dict:
    """落盘用的最小字段集：proc / logPath 这些运行时句柄不能序列化"""
    keep = ("id", "audio", "kind", "flags", "argv", "status", "out", "rc", "pid",
            "attempts", "created", "started", "finished", "reason")
    return {k: j[k] for k in keep if k in j}


def _save_queue_locked() -> None:
    """原子落盘（临时文件 + replace）：断电时要么旧队列要么新队列，不会写一半"""
    try:
        QUEUE_DIR.mkdir(exist_ok=True)
        data = {"version": QUEUE_VERSION, "seq": _job_seq,
                "jobs": [_queue_record(j) for j in JOBS]}
        tmp = QUEUE_FILE.with_name(QUEUE_FILE.name + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, QUEUE_FILE)
    except Exception as e:
        # 不能静默：落盘失败＝重启后任务凭空消失
        print(f"[queue] save failed: {e}", flush=True)


def _pid_alive(pid: int) -> bool:
    """pid 还是不是那条转写进程。只 kill -0 不够——重启后 pid 可能被系统复用给了别人"""
    if not pid:
        return False
    if IS_WIN:
        import ctypes
        from ctypes import wintypes
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        try:
            code = wintypes.DWORD()
            if not k32.GetExitCodeProcess(h, ctypes.byref(code)):
                return False
            return code.value == 259  # STILL_ACTIVE
        finally:
            k32.CloseHandle(h)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    try:
        cmd = Path(f"/proc/{pid}/cmdline").read_bytes().decode("utf-8", "replace")
    except OSError:
        return True  # 没有 /proc（非 Linux）时只能信 kill -0
    # 启动器、stem 驱动、纯钢琴驱动以及 systemd-inhibit 包裹层都在 cmdline 里，认这几个
    return any(x in cmd for x in ("start-sheetsage2", "stem_voices", "piano2hands_transcribe", "systemd-inhibit"))


def _kill_tree(pid: int) -> None:
    """按进程组杀：转写是 bash → python → 模型三层，只杀父进程会漏掉重孙子"""
    if IS_WIN:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
        return
    try:
        os.killpg(os.getpgid(pid), signal.SIGKILL)
    except Exception:
        try:
            os.kill(pid, signal.SIGKILL)
        except Exception:
            pass


class AdoptedProc:
    """接手服务器重启前就在跑、不是本进程 spawn 的转写进程。

    Popen 对象只存在于 spawn 它的进程里；重启后拿不回来，只能凭 pid 看它活没活、
    按进程组杀。退出码同样拿不到，就从日志里的「产物目录：」判成败——那行只有启动器
    成功收尾才打。
    """

    def __init__(self, pid: int, log_path: str):
        self.pid = pid
        self.log_path = log_path
        self._rc = None

    def poll(self):
        if _pid_alive(self.pid):
            return None
        if self._rc is None:
            self._rc = 0 if _log_output_dir(self.log_path) else -1
        return self._rc

    def wait(self, timeout: float | None = None):
        deadline = None if timeout is None else time.time() + timeout
        while self.poll() is None:
            if deadline is not None and time.time() >= deadline:
                raise subprocess.TimeoutExpired(str(self.pid), timeout)
            time.sleep(0.2)
        return self._rc

    def kill(self) -> None:
        _kill_tree(self.pid)


# ---- 转写期间不许系统睡：一觉睡过去，8 分钟的任务就断在半路 ----
# 先试「睡眠 + 空闲 + 合盖」（笔记本合上盖子也接着转），有的发行版不允许挡合盖，
# 就退回只挡睡眠/空闲。探到的前缀缓存下来，别每个任务都探一次。
_AWAKE_WHAT = ("sleep:idle:handle-lid-switch", "sleep:idle")
_si_prefix = None  # None = 还没探测；False = 不可用；list = 实际用的前缀


def _inhibit_prefix(what: str) -> list[str]:
    return ["systemd-inhibit", f"--what={what}", "--who=score-browser",
            "--why=转写进行中，保持系统唤醒", "--mode=block"]


def _resolve_si_prefix():
    """探一次这台机器能用哪个 --what，能挡合盖就挡合盖；结果缓存，别每个任务探一遍。

    机器上没 systemd（WSL 一类）或 polkit 不放行时返回 False，调用方退回不包。
    """
    global _si_prefix
    if _si_prefix is not None:
        return _si_prefix
    _si_prefix = False
    if not shutil.which("systemd-inhibit"):
        print("[power] 没有 systemd-inhibit，转写期间不阻止系统睡眠", flush=True)
    else:
        for what in _AWAKE_WHAT:
            try:
                r = subprocess.run(_inhibit_prefix(what) + ["true"],
                                   capture_output=True, text=True, timeout=10)
            except Exception as e:
                print(f"[power] systemd-inhibit 探测失败：{e}", flush=True)
                break
            if r.returncode == 0:
                _si_prefix = _inhibit_prefix(what)
                break
            print(f"[power] systemd-inhibit --what={what} 不可用："
                  f"{(r.stderr or '').strip()[:200]}", flush=True)
    return _si_prefix


def awake_wrap(cmd: list[str]) -> list[str]:
    """Linux：把任务包进 systemd-inhibit，跑的时候挡住 suspend/idle（能挡的话连合盖也挡）。

    抑制锁跟着子进程走，不跟服务器走——服务器自己崩了，正在跑的转写仍然不会让系统睡。
    任务之间的空窗由 _resident_inhibit_loop() 那把常驻锁补，两条并存。
    """
    if IS_WIN or not cmd:
        return cmd
    pfx = _resolve_si_prefix()
    return pfx + cmd if pfx else cmd


# 任务级那条锁只在自己的 bash 活着的时候存在：上一条收尾到下一条起跑之间是空的，
# 实测能空出 6 分钟（子进程变僵尸没回收、队列没推进），而电池侧的自动挂起本机实测
# 15 分钟无操作就睡——这个空窗足够把整条队列睡在半路。所以服务器一起来就另外挂一把
# 不跟任务走的锁。不长攥：每 30 秒重新注册一次，服务器被 kill -9 也最多再多挡 30 秒
# 就自己放掉，不会留一条永远不醒的孤儿锁让机器从此睡不了。
_RESIDENT_LOCK_SECS = 30
_si_resident_at = 0.0  # 常驻锁最近一次还活着的时刻；0 = 从来没有过


def _resident_inhibit_loop() -> None:
    """注册一把管 30 秒的锁，攥到它自己到期，再注册下一把；锁活着就每 2 秒续一次心跳。"""
    global _si_resident_at
    while True:
        pfx = _resolve_si_prefix()
        if not pfx:
            return
        try:
            proc = subprocess.Popen(
                pfx + ["sleep", str(_RESIDENT_LOCK_SECS)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                stdin=subprocess.DEVNULL)
        except Exception as e:
            print(f"[power] 常驻抑制锁起不来：{e}，10 秒后重试", flush=True)
            time.sleep(10)
            continue
        deadline = time.time() + _RESIDENT_LOCK_SECS + 120  # sleep 自己赖着不走就动手
        while proc.poll() is None:
            _si_resident_at = time.time()
            if time.time() > deadline:
                break
            time.sleep(2)
        proc.kill()
        proc.wait()


def resident_awake() -> bool:
    """常驻锁这一轮还活着吗（掉线超过 4 个周期就不算）。Windows 侧没有常驻锁。"""
    return not IS_WIN and time.time() - _si_resident_at < _RESIDENT_LOCK_SECS * 4


def power_backend() -> str:
    if IS_WIN:
        return "SetThreadExecutionState"
    return "systemd-inhibit" if shutil.which("systemd-inhibit") else ""


def _keep_awake_loop() -> None:
    """Windows：SetThreadExecutionState 的状态绑在调用线程上，所以固定在一条线程里来回切。

    只加 ES_SYSTEM_REQUIRED（不许睡眠），不加 ES_DISPLAY_REQUIRED——屏幕该灭就灭。
    """
    import ctypes
    ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
    k32 = ctypes.windll.kernel32
    state = None
    while True:
        with _Q_LOCK:
            busy = any(j["status"] == "running" for j in JOBS)
        if busy != state:
            if not k32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if busy else 0)):
                print("[power] SetThreadExecutionState 调用失败，转写期间不阻止睡眠", flush=True)
                return
            state = busy
            print(f"[power] 系统唤醒锁：{'开' if busy else '关'}", flush=True)
        time.sleep(2)


def _restore_queue() -> None:
    """服务启动时把上次的队列读回来。

    · 还在跑的子进程（服务器崩了但子进程没死）→ 接手，不重复起一份；
    · 已经死掉的任务 → 自动重新排队（模型不支持半途续跑，只能从头再来一遍，有次数上限）；
    · 排队中的原样排队，历史记录保留。
    """
    global _job_seq
    try:
        data = json.loads(QUEUE_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return
    except Exception as e:
        print(f"[queue] 读不了 {QUEUE_FILE}：{e}（按空队列启动）", flush=True)
        return
    recs = data.get("jobs") if isinstance(data, dict) else None
    if not isinstance(recs, list):
        return
    resumed = 0
    with _Q_LOCK:
        ids = [int(r.get("id") or 0) for r in recs if isinstance(r, dict)]
        _job_seq = max([int(data.get("seq") or 0)] + ids + [0])
        for r in recs:
            if not isinstance(r, dict) or not r.get("id") or not r.get("audio"):
                continue
            j = {k: r.get(k) for k in ("id", "audio", "kind", "flags", "argv", "out",
                                       "rc", "pid", "attempts", "created", "started",
                                       "finished", "reason")}
            if not isinstance(j.get("flags"), list):
                j["flags"] = []
            j["status"] = r.get("status") or "failed"
            j["out"] = _clean_job_out(j.get("out", ""))
            # 旧版本曾把 [HH:MM:SS] 行戳拼进产物目录名，导致 audio_sources 也记成带时间戳的坏键。
            # 恢复队列时顺手把这类任务的源音频补记到清理后的歌名下，并移除坏键。
            if j["status"] in ("done", "failed") and j.get("out") and j.get("audio"):
                out_dir = Path(j["out"])
                if out_dir.is_dir():
                    song = out_dir.name
                    m = load_audio_sources()
                    if not audio_source_of(m, song):
                        set_audio_source(m, song, j["audio"])
                        for k in [k for k in m if k != song and _clean_job_out(k) == song]:
                            m.pop(k, None)
                        try:
                            save_audio_sources(m)
                        except Exception:
                            pass
            if j["status"] == "running":
                log_path = str(QUEUE_DIR / f"job-{j['id']}.log")
                if j.get("pid") and _pid_alive(int(j["pid"])):
                    j["proc"] = AdoptedProc(int(j["pid"]), log_path)
                    j["logPath"] = log_path
                    print(f"[queue] 接手仍在跑的任务 #{j['id']}（pid {j['pid']}）", flush=True)
                elif _log_output_dir(log_path):
                    # 崩在「跑完了但还没记账」那一瞬：按日志里的产物目录直接记完成，别白跑第二遍
                    j["status"] = "done"
                    j["rc"] = 0
                    j["out"] = _log_output_dir(log_path)
                    j["finished"] = j.get("finished") or time.time()
                else:
                    j["status"] = "interrupted"
            JOBS.append(j)
        for j in JOBS:
            if j["status"] != "interrupted":
                continue
            if j.get("attempts", 0) <= MAX_AUTO_RESUME:
                j["status"] = "queued"
                j["reason"] = "上次中断，已自动重新排队"
                resumed += 1
            else:
                j["status"] = "failed"
                j["reason"] = f"中断后自动重跑过 {MAX_AUTO_RESUME} 次仍未完成，请手动重排"
                j["finished"] = j.get("finished") or time.time()
        _save_queue_locked()
        _start_next_locked()
    if JOBS:
        print(f"[queue] 恢复队列：{len(JOBS)} 条记录，{resumed} 条中断任务重新排队", flush=True)


def _prune() -> None:
    """只裁已结束的历史。运行中/排队中的任务一条都不能丢：把运行中的条目裁出去之后，
    _start_next 会以为队列空闲，于是再起一个转写——多个 SheetSage2 并行抢 CPU/GPU，
    整台机器直接卡死（队列超过 30 条就会踩到，实测 35 首会起 6 个）。
    顺带：被裁掉的进程再也取消不了，也不会挡住「重启进程」。"""
    dead = [i for i, j in enumerate(JOBS) if j["status"] not in ("running", "queued")]
    for i in reversed(dead[:max(0, len(dead) - MAX_HISTORY)]):
        del JOBS[i]


def _enqueue(job: dict) -> int:
    """入队：发号、追加、裁历史、尝试启动。返回任务 id。"""
    global _job_seq
    with _Q_LOCK:
        _job_seq += 1
        job["id"] = _job_seq
        job.setdefault("created", time.time())
        job.setdefault("attempts", 0)
        JOBS.append(job)
        _prune()
        _save_queue_locked()
        _start_next()
        return _job_seq


def _start_next() -> None:
    """空闲时启动队首任务（已有任务在跑就不动）"""
    with _Q_LOCK:
        _start_next_locked()


def _start_next_locked() -> None:
    if any(j["status"] == "running" for j in JOBS):
        return
    for j in JOBS:
        if j["status"] != "queued":
            continue
        QUEUE_DIR.mkdir(exist_ok=True)
        log_path = str(QUEUE_DIR / f"job-{j['id']}.log")
        # 中断后续跑：接着写同一份日志（用 a 不覆盖），并划一条分隔线
        resume = j.get("attempts", 0) > 0
        log = open(log_path, "ab" if resume else "wb")
        if resume:
            log.write(f"\n===== 中断后重新开始（第 {j.get('attempts', 0) + 1} 次）"
                      f" {time.strftime('%Y-%m-%d %H:%M:%S')} =====\n".encode("utf-8"))
            log.flush()
        if j.get("argv"):
            # 分 stem 双声部这类自带环境的任务：直接给完整命令，不走启动器
            cmd = list(j["argv"])
        elif IS_WIN:
            # Windows：走 .cmd 启动器（同一套开关）。.cmd 是 GBK + chcp 936，
            # 所以日志按 GBK 落盘，读取统一走 read_job_log() 的 utf-8→gbk 回退
            cmd = ["cmd", "/c", str(TRANSCRIBE_CMD), j["audio"]] + j["flags"]
        else:
            cmd = ["bash", str(TRANSCRIBE_SH), j["audio"]] + j["flags"]
        # 设置页「转写用 GPU」：影响走启动器的任务，以及自带 argv 但内部会再调启动器的纯钢琴任务
        job_env = None
        if (not j.get("argv") or j.get("kind") == "piano2hands") and settings_effective().get("transcribe_gpu"):
            job_env = dict(os.environ, REFINED_DEVICE="cuda")
            # Linux .sh 的主转写解释器默认回退 CPU/主 env（venv 或 conda sheetsage2），
            # 不会自动切 ROCm 的 sheetsage2-gpu，只透传 cuda 会把设备交给无 ROCm torch 的
            # 解释器。把设置/probe 同源解析的 GPU 解释器经 REFINED_PY 注入（.sh 仅在未设
            # REFINED_PY 时才回退 venv/conda；REFINED_ENV 会被 venv/bin/python 先命中，不可靠）。
            # Windows 走 .cmd + venv-rocm10 自有闭环，不注入 REFINED_PY；stem argv 任务上面已排除。
            if not IS_WIN:
                gpu_py = transcribe_gpu_py()
                if gpu_py:
                    job_env["REFINED_PY"] = str(gpu_py)
        try:
            j["proc"] = subprocess.Popen(
                awake_wrap(cmd), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL, cwd=str(HERE), start_new_session=not IS_WIN,
                env=job_env)
        except Exception as e:
            log.close()
            j["status"] = "failed"
            j["reason"] = f"启动失败：{e}"[:300]
            j["finished"] = time.time()
            _save_queue_locked()
            continue
        # 输出经线程转发，逐行盖 [HH:MM:SS]；日志句柄也由那条线程关
        threading.Thread(target=_pump_job_log, args=(j["proc"], log), daemon=True).start()
        j["logPath"] = log_path
        j["pid"] = j["proc"].pid
        j["status"] = "running"
        j["started"] = time.time()
        j["attempts"] = j.get("attempts", 0) + 1
        j.pop("reason", None)
        _save_queue_locked()
        return


def _pump_job_log(proc: subprocess.Popen, log) -> None:
    """把子进程输出逐行转发进日志，每行前面盖一个 [HH:MM:SS]。

    以前是 stdout 直接重定向到文件，日志里一行时间都没有，只能看到整首的总耗时，
    分不清是模型推理慢、还是后面排位图慢。这里逐块读、按换行切行再盖戳；
    没有换行的尾巴（tqdm 那种回车刷新的进度）原样落盘，不攒着，面板照样实时；
    但只在真正的新行开头盖戳，块边界落在行中间时不插时间戳，避免把路径等正文截坏。

    字节原样转发、不在这里解码：Windows 的 cmd 输出是 GBK、node 输出是 UTF-8，
    整份只认一种编码会互相解坏，read_job_log() 仍按行做 utf-8→gbk 回退。"""
    def stamp() -> bytes:
        return b"[" + time.strftime("%H:%M:%S").encode("ascii") + b"] "

    mid_line = False
    try:
        out = proc.stdout
        while out is not None:
            chunk = out.read1(65536)   # read1 有数据就返回，不像 read(n) 会等满
            if not chunk:
                break
            parts: list[bytes] = []
            data = chunk
            while data:
                if not mid_line:
                    parts.append(stamp())
                nl = data.find(b"\n")
                if nl < 0:
                    parts.append(data)
                    mid_line = True
                    break
                parts.append(data[:nl + 1])
                data = data[nl + 1:]
                mid_line = False
            if parts:
                log.write(b"".join(parts))
                log.flush()
        if mid_line:
            log.write(b"\n")
    except Exception as e:
        try:
            log.write(f"\n[log] 日志转发中断：{e}\n".encode("utf-8"))
        except Exception:
            pass
    finally:
        try:
            log.close()
        except Exception:
            pass


def read_job_log(path: str) -> str:
    """读转写日志。Linux 侧整份 UTF-8；Windows 侧是**混合编码**：cmd 的 echo 按 chcp
    （936 → GBK）落盘，node/简谱输出是 UTF-8。所以必须按行解码（单行内编码是统一的）：
    整份只试一种编码时，GBK 段和 UTF-8 段会互相把对方解坏，最后退到 utf-8+replace，
    `产物目录：` 变成乱码 → 正则匹配不到 → 源音频记不下来、进度日志面板也是花屏。
    `产物目录：` 是中文，不能写死 utf-8。"""
    raw = Path(path).read_bytes()
    lines = []
    for line in raw.split(b"\n"):
        if line.isascii():
            lines.append(line.decode("ascii"))
            continue
        for enc in ("utf-8", "gbk"):
            try:
                lines.append(line.decode(enc))
                break
            except UnicodeDecodeError:
                continue
        else:
            lines.append(line.decode("utf-8", errors="replace"))
    return "\n".join(lines)


_JOB_OUT_STAMP_RE = re.compile(r"(?:\s*\[\d{1,2}:\d{2}:\d{2}\])+\s*$")


def _clean_job_out(value: str) -> str:
    """去掉旧日志块边界混进来的行首时间戳尾巴，只留真实产物目录。"""
    s = (value or "").strip()
    while True:
        cleaned = _JOB_OUT_STAMP_RE.sub("", s).rstrip()
        if cleaned == s:
            return s
        s = cleaned


def _log_output_dir(log_path: str) -> str:
    """日志里最后一条「产物目录：」——只有启动器成功收尾才打，用它补记成败"""
    try:
        hits = re.findall(r"产物目录：(.+)", read_job_log(log_path))
        return _clean_job_out(hits[-1]) if hits else ""
    except Exception:
        return ""


def _safe_stem(name: str) -> str:
    """与启动器的 safe_name 对齐：转写输出目录名 = 音频名去掉扩展名后的安全名"""
    s = re.sub(r'[:?*|"<>]', "_", name).replace("\\", "_")
    return s.lstrip(" \t\r\n").rstrip(" \t\r\n.") or "untitled"


def _job_touches_song(j: dict, song: Path) -> bool:
    """这单是不是在写这首歌的目录：转写按音频名起输出目录，分 stem 任务的 argv 里直接带目录"""
    if j.get("status") not in ("running", "queued"):
        return False
    try:
        if j.get("out") and Path(j["out"]).resolve() == song:
            return True
        args = [str(a) for a in (j.get("argv") or []) + (j.get("flags") or [])]
        for i, a in enumerate(args):
            if a == "--output" and i + 1 < len(args) and Path(args[i + 1]).resolve() == song:
                return True
            if Path(a).resolve() == song:
                return True
    except OSError:
        pass
    audio = j.get("audio") or ""
    return bool(audio) and _safe_stem(Path(audio).stem) == song.name


def _finalize(j: dict) -> None:
    with _Q_LOCK:
        _finalize_locked(j)


def _finalize_locked(j: dict) -> None:
    """任务结束：标记结果、解析产物目录、记录源音频、启动下一个"""
    j["rc"] = j["proc"].poll()
    j["status"] = "done" if j["rc"] == 0 else "failed"
    j["finished"] = time.time()
    j["out"] = _log_output_dir(j.get("logPath") or "") or j.get("out", "")
    if j["status"] == "failed" and not j.get("reason") and isinstance(j.get("proc"), AdoptedProc):
        j["reason"] = "接手后发现进程已退出，日志里没有「产物目录」（被外部杀掉？）"
    if j["out"] and j["audio"]:
        m = load_audio_sources()
        set_audio_source(m, Path(j["out"]).name, j["audio"])
        try:
            save_audio_sources(m)
            _invalidate_audio_index()  # 新歌目录可能带来新的搜索起点
        except Exception as e:
            # 不能静默：日志解不出编码时 j["out"] 为空，写盘失败时记录直接丢失，
            # 两种都表现为「转写成功了但原曲位置没记住」
            print(f"[audio-source] save failed: {e}", flush=True)
    _save_queue_locked()
    _start_next_locked()


def job_status() -> dict:
    with _Q_LOCK:
        for j in JOBS:
            if j["status"] == "running" and j["proc"].poll() is not None:
                _finalize_locked(j)
        current = next((j for j in JOBS if j["status"] == "running"), None)
        cur_audio = current["audio"] if current else None
        cur_log = current.get("logPath") if current else None
        jobs = [{"id": j["id"], "audio": j["audio"], "status": j["status"],
                 "kind": j.get("kind", "transcribe"),
                 "out": _clean_job_out(j.get("out", "")), "rc": j.get("rc"),
                 "reason": j.get("reason", ""), "attempts": j.get("attempts", 0),
                 "started": j.get("started"), "finished": j.get("finished")}
                for j in JOBS]
    # 读日志可能有点慢，放到锁外面，别让入队请求跟着等
    tail = ""
    if cur_log:
        try:
            tail = read_job_log(cur_log)[-2600:]
        except Exception:
            pass
    how = power_backend()
    return {
        "running": cur_audio is not None,
        "audio": cur_audio,
        "log": tail,
        "jobs": jobs,
        # 转写期间是否真的锁住了系统睡眠；前端拿它告诉用户「不会睡过去」
        # 两把锁任一把在就算：任务级跟着子进程走（服务器崩了也还在），常驻级补任务之间的空窗
        "awake": {"on": bool(how) and (cur_audio is not None or resident_awake()), "how": how},
    }


def _monitor_loop() -> None:
    """开发者监测线程：每 5 秒采样一次；真正落盘频率由 heartbeat_sec 控制。"""
    while True:
        try:
            MONITOR.observe()
        except Exception as e:
            print(f"[monitor] observe failed: {e}", flush=True)
        time.sleep(5.0)


# 五线谱渲染要 playwright：优先安装根下的 Refined venv（新布局），
# 其次旧机器的 conda 环境 sheetsage2，再退服务器自身 Python 与 PATH。
# 结果缓存（subprocess 探测不便宜，每次补五线谱只需要一次）。
_staff_python = None


def staff_python() -> str:
    global _staff_python
    if _staff_python:
        return _staff_python
    cands = [os.environ.get("JIANPU_PY"), str(REFINED_PY)]
    if not IS_WIN:
        cands.append(str(Path.home() / "miniconda3" / "envs" / "sheetsage2" / "bin" / "python"))
        cands.append(str(Path.home() / "anaconda3" / "envs" / "sheetsage2" / "bin" / "python"))
    cands += [sys.executable, "python3", "python"]
    for c in cands:
        if not c:
            continue
        try:
            r = subprocess.run([str(c), "-c", "import playwright"],
                               capture_output=True, timeout=20)
            if r.returncode == 0:
                _staff_python = str(c)
                return _staff_python
        except Exception:
            continue
    _staff_python = sys.executable  # 没有 playwright 也能跑：cli 会降级并给出提示
    return _staff_python


# 纯钢琴双手谱：默认 SheetSage2 转写完成后，追加跑 Transkun V2 + PM2S 双手谱，
# 同时输出两份独立谱组：无速度曲线的 `<歌>/固定调简谱·钢琴双手`（排前）和带
# `@tempoCurve` 的 `<歌>/固定调简谱·钢琴双手·速度曲线`。解释器和 PM2S 仓库路径按
# 「设置页（.settings.json）> 环境变量 PIANO2JP_PY / PIANO2JP_PM2S_REPO > 自动探测」解析；
# 未配 PM2S 时会尝试在解释器旁找 PM2S 仓库。
PIANO2HANDS_SCRIPT = HERE.parent / "audio" / "piano2jp" / "piano2hands_transcribe.py"


def piano2jp_resolution() -> dict:
    """当前生效的纯钢琴环境（设置页 / 环境变量 / 自动探测，与 doctor 同一套解析）。"""
    return p2jcfg.resolve_piano2jp(settings=load_settings(), environ=os.environ,
                                   platform=sys.platform)


def piano2jp_python() -> Path | None:
    return piano2jp_resolution()["py_path"]


def piano2hands_pm2s_repo(py: Path | None = None) -> Path | None:
    res = piano2jp_resolution()
    if res["pm2s_repo_path"] is not None:
        return res["pm2s_repo_path"]
    if res["pm2s_repo"]:
        return None   # 显式配置了无效路径时不做旁路猜测
    if py is not None and py.is_file():
        for parent in list(py.resolve().parents)[:4]:
            cand = parent / "PM2S"
            if (cand / "pm2s").is_dir():
                return cand
    return None


def piano2hands_config() -> tuple[dict | None, str]:
    if not PIANO2HANDS_SCRIPT.is_file():
        return None, f"找不到纯钢琴双手谱驱动脚本：{PIANO2HANDS_SCRIPT}"
    res = piano2jp_resolution()
    py = res["py_path"]
    if not py:
        return None, (res["py_error"] or
                      "未配置纯钢琴双手谱环境：请在设置页「纯钢琴双手谱环境」填写 Python 解释器，"
                      "或设置环境变量 PIANO2JP_PY 指向已安装 transkun 的 Python 解释器")
    repo = res["pm2s_repo_path"]
    if not repo:
        return None, (res["pm2s_repo_error"] or
                      "未配置 PM2S 仓库：请在设置页「纯钢琴双手谱环境」填写包含 pm2s/ 的 PM2S 目录，"
                      "或设置环境变量 PIANO2JP_PM2S_REPO")
    if not Path(node_bin()).is_file() and not shutil.which(str(node_bin())):
        return None, "未找到 Node.js，无法渲染纯钢琴双手谱预览"
    return {"py": py, "pm2s_repo": repo, "node": node_bin()}, ""


def _piano2hands_argv(audio: str, out: Path, cfg: dict | None = None) -> list[str]:
    if cfg is None:
        cfg, msg = piano2hands_config()
        if not cfg:
            raise RuntimeError(msg)
    return [
        str(cfg["py"]), "-u", str(PIANO2HANDS_SCRIPT),
        "--audio", str(audio), "--out-dir", str(out),
        "--pm2s-repo", str(cfg["pm2s_repo"]),
        "--node", str(cfg["node"]), "--render-python", staff_python(),
    ]


def song_octave(song: Path) -> str:
    """沿用现有固定调谱的八度偏移，补出来的派生谱与已有谱一致"""
    rep = song / "固定调简谱" / "report.json"
    try:
        return str(json.loads(rep.read_text(encoding="utf-8")).get("octaveShift", "auto"))
    except Exception:
        return "auto"


def gen_products(song: Path, what: str, transpose: str = "") -> dict:
    """对已转写的目录补排转调谱 / 双声部——只走 lab 路径，不重跑模型。
    生成到临时目录再只搬目标子目录，绝不覆盖已有的简谱产物（可能有手工编辑）。"""
    octave = song_octave(song)
    tmp = Path(tempfile.mkdtemp(prefix="gen2jp-"))
    dest_suffix = ""
    try:
        cmd = [node_bin(), str(SHEET2JP / "dist" / "cli.mjs"), str(song), "-o", str(tmp),
               "--octave-shift", octave]
        move_prefix = ()
        if what == "voices":
            # 模型只出一条单旋律线：Vocal 是人声段、Ins 是前奏/间奏/尾奏，两条 lab 时间互不重叠。
            # --all-voices 现在会自动检测这种「伪双声部」并合并成一条完整单旋律（前奏/间奏/尾奏
            # 不再写休止）；真 stem 双声部两条线显著重叠，仍按两行排。
            cmd += ["-f", "jp,svg,je", "--all-voices"]
            move_prefix = ("固定调简谱", "首调简谱")
            # 后缀按实际结果定：普通歌零重叠→合并成单旋律（·完整单旋律）；
            # stem 真双声部两条线重叠→仍两行（·双声部）。见下面的 report.multiVoice 判断
            dest_suffix = ""
        elif what == "transpose":
            # 转调目标只能是调名：会进目录名，顺便挡住奇怪字符
            key = (transpose or "").strip()
            if not re.fullmatch(r"[A-Ga-g][#b]?m?", key):
                return {"error": "转调目标必须是调名，如 C / Bb / F# / Am"}
            # 只出固定调简谱（首调谱转调后数字不变，没有意义）
            cmd += ["-f", "jp,svg,je", "--notation", "fixed", "--transpose", key]
            move_prefix = ("固定调简谱",)
        else:
            return {"error": "what 只支持 transpose / voices"}
        r = subprocess.run(cmd, cwd=SHEET2JP, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=900)
        moved = []
        if r.returncode == 0:
            for sub in sorted(tmp.iterdir()):
                if sub.is_dir() and sub.name.startswith(move_prefix):
                    suffix = dest_suffix
                    if what == "voices" and not suffix:
                        try:
                            mv = bool(json.loads((sub / "report.json").read_text(
                                encoding="utf-8")).get("multiVoice"))
                        except Exception:
                            mv = True  # 读不到就按双声部留原名，别误标成单旋律
                        suffix = "·双声部" if mv else "·完整单旋律"
                    dest = song / (sub.name + suffix)
                    if dest.exists():
                        shutil.rmtree(dest)
                    shutil.move(str(sub), str(dest))
                    moved.append(dest.name)
        log = (r.stdout or "")[-2000:]
        if r.returncode != 0:
            return {"error": f"cli 退出码 {r.returncode}\n{log}"}
        if not moved:
            return {"error": f"没有生成目标产物\n{log}"}
        return {"ok": True, "moved": moved, "log": log[-600:]}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def bak_name(target: Path) -> Path:
    """留档档名：`<原名>.bak-时间戳`；同一秒里已有同名就再挂 -2、-3，别把上一份档盖掉。
    时间戳只到秒，连打两次（脚本批量改写、或并发请求）第二次会直接覆盖第一次的档。
    占坑用 O_EXCL 而不是先查存在：两个线程挑中同一个名字时也不会互相盖。"""
    stem = f"{target.name}.bak-{time.strftime('%Y%m%d-%H%M%S')}"
    cand = target.with_name(stem)
    n = 2
    while True:
        try:
            with open(cand, "xb"):
                pass
            return cand
        except FileExistsError:
            cand = target.with_name(f"{stem}-{n}")
            n += 1


def rebuild_je(jp: Path) -> dict:
    """保存 score.jp 后重建同目录的 score.je.txt：CLI 的 `-f je`（读 .jp → generateJe），不重跑模型。
    失败只回报原因——脚本可能改坏了，但保存本身还是要落地。

    覆盖前先把旧的一份留档（score.je.txt.bak-时间戳，与 score.jp 同口径）。
    为什么还要留档：原始那份确实可追溯——2026-11-01 抽两首没手工改过的组（02 Hinagiku、
    03. 出走），在 scratch 用 lab 链重排（拍格量化与 --je-from-lab 两种），与盘上的
    score.je.txt **逐字节相同**；result.json / report.json 不存 je 正文，但 lab 输入还在。
    只是 💾 保存之后 je 跟的是改过的 score.jp，那些中间状态 lab 链复现不出来，
    留档保的正是「每一次编辑后那一份」。失败时也留着：那时盘上 je 没动，多一份副本没坏处。"""
    je = jp.with_name("score.je.txt")
    bak = None
    if je.is_file():
        bak = bak_name(je)
        shutil.copyfile(str(je), str(bak))
    try:
        r = subprocess.run([node_bin(), str(SHEET2JP / "dist" / "cli.mjs"), str(jp), "-f", "je"],
                           cwd=SHEET2JP, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=180)
    except Exception as e:
        return {"ok": False, "reason": f"{type(e).__name__}: {e}"[:300],
                "bak": bak.name if bak else None}
    if r.returncode != 0 or not je.is_file():
        reason = (r.stderr or r.stdout or "").strip() or f"cli 退出码 {r.returncode}"
        return {"ok": False, "reason": reason[:300], "bak": bak.name if bak else None}
    summary = next((ln.strip() for ln in (r.stdout or "").splitlines() if "数字谱" in ln), "")
    return {"ok": True, "path": str(je), "summary": summary,
            "bak": bak.name if bak else None}


# 带词导出另存的名字前缀：无词的 score-N.* 是转写链的口径（`--lyrics` 默认 none），
# 带词版不覆盖它，两份并排放在谱组里
LYRIC_PREFIX = "score-词"

# ---- 词行状态表（`.lyric-lines.json`）：哪句不唱、哪句用人工摊好的槽 ----
# 存在谱组目录里（不是歌曲目录）：同一首歌的不同谱组音格不同，摊法不能共用一份。
# 键是「百分秒|清洗后的歌词文本」（与 sheet2jp 的 lyricLineKey 同一算法），
# 所以 .lrc 里增删句子不会让状态挪到别的句子上；行号会变，这个键不会。
LYRIC_MODES_FILE = ".lyric-lines.json"
_L_MODES_LOCK = threading.Lock()


def lyric_modes_path(group: Path) -> Path:
    return group / LYRIC_MODES_FILE


def load_lyric_modes(group: Path) -> dict:
    """读词行状态表。坏文件当没有：配词照常按 .lrc 走，别让半截 JSON 卡住产物"""
    try:
        data = json.loads(lyric_modes_path(group).read_text(encoding="utf-8"))
    except Exception:
        return {}
    lines = data.get("lines") if isinstance(data, dict) else None
    return lines if isinstance(lines, dict) else {}


def save_lyric_modes(group: Path, modes: dict) -> None:
    """原子落盘（与看板/队列同一套路）。条目摘光就删文件——
    留着空表会让转写链误以为「这首歌的词是人工定过的」而白跑一遍配词。"""
    p = lyric_modes_path(group)
    if not modes:
        try:
            p.unlink()
        except FileNotFoundError:
            pass
        return
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps({"v": 1, "lines": modes}, ensure_ascii=False, indent=1),
                   encoding="utf-8")
    os.replace(tmp, p)


def group_of(rel: object) -> Path | None:
    """body 里的相对路径 → 产物根下的某一组谱面；越界、不是目录都返回 None"""
    rel = str(rel or "")
    if not rel:
        return None
    try:
        p = (ROOT / rel).resolve()
    except Exception:
        return None
    return p if ROOT.resolve() in p.parents and p.is_dir() else None


def lyric_rows(group: Path) -> dict:
    """这首歌的词行清单：只把 .lrc 解析成一行一句，不碰谱面、不写产物。

    不用 /api/compile 顺手给的 `report.rows`：那份要先能把词配上谱才出得来，
    而「谱已固化（脚本里有 L:）」和「谱编译不过」恰恰是最需要看清单的时候。

    跑过音频裁判就把它落在产物根的逐行明细一起交给解析器，每行多个 `audio`（戳 vs 录音的差值）；
    顺带回本首的汇总和「跑完之后 .lrc/谱面/跳过状态又没动过」，面板抬头据此说明数字还能不能信。
    跳过状态按「固定调简谱」那组比——裁判备料用的就是它（write_tifa_prepared），不是面板开着的这组。"""
    song = group.parent.name
    lrc = find_lrc(song)
    if not lrc:
        return {"error": f"「{song}」找不到 .lrc：放进歌曲目录，"
                         "或先用「🎵 原曲」定位源音频，把同名 .lrc 放在它旁边"}
    args = [node_bin(), str(HERE / "lyric-rows.mjs"), lrc]
    kana = ROOT / song / "kana.lab"
    if kana.is_file():
        args.append(str(kana))
    au = a_stats(song) or {}
    lines = a_lines_file(song)
    if lines:
        args += ["--audio", str(lines)]
    try:
        r = subprocess.run(args, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=60)
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"[:300]}
    out = (r.stdout or "").strip()
    try:
        data = json.loads(out) if out else {}
    except Exception:
        return {"error": f"词行清单读不出来：{(r.stderr or out)[:300]}"}
    if data.get("error"):
        return {"error": str(data["error"])[:300]}
    try:
        updated = max((p.stat().st_mtime for p in group.parent.glob("*/score.jp")), default=0.0)
        lrc_mtime = Path(lrc).stat().st_mtime
    except OSError:
        lrc_mtime = updated = 0.0
    return {"ok": True, "lrc": Path(lrc).name, "song": song,
            "rows": data.get("rows") or [], "modes": load_lyric_modes(group),
            "audio": au or None, "audioLines": bool(lines),
            "audioStale": bool(au) and (max(updated, lrc_mtime) > au.get("at", 0)
                                        or audio_skip_stale(song, au))}


def lyric_lines_import(group: Path) -> dict:
    """词行面板「⟲ 从 L: 反解」：把盘上已经固化的 `L:` 按行拆成「每行一份固定槽」，
    写进这一组的 `.lyric-lines.json`。

    为什么要它：`L:` 是全曲一条扁平序列，槽与音严格 1:1。人工在两个音上合并出一个
    `{なら}` 就得在别处补一个空槽，补的位置一换，后面每个句首都得重挪一遍。拆成每行一份
    之后行与行互不影响，改完再点一次「📌 固化」即可。
    只写状态表，不碰 score.jp——这一步不改变现有谱面。"""
    score = group / "score.jp"
    if not score.is_file():
        return {"error": "这一组没有 score.jp"}
    try:
        src = score.read_text(encoding="utf-8")
    except OSError as e:
        return {"error": f"读不出 score.jp：{e}"[:300]}
    if not re.search(r"^\s*L[(\s:]", src, re.M):
        return {"error": "谱面里还没有 L: 歌词行：先点「📌 固化」再反解（自动配词本来就不需要它）"}
    song = group.parent.name
    lrc = find_lrc(song)
    if not lrc:
        return {"error": f"「{song}」找不到 .lrc：放进歌曲目录，或先用「🎵 原曲」定位源音频"}
    script = SHEET2JP / "tools" / "lyric-lines-import.mjs"
    if not script.is_file():
        return {"error": f"找不到 {script}"}
    args = [node_bin(), str(script), "--group", str(group), "--lrc", str(lrc),
            "--json", "--write"]
    kana = group.parent / "kana.lab"
    if kana.is_file():
        args += ["--kana", str(kana)]
    try:
        r = subprocess.run(args, cwd=SHEET2JP, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=180)
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"[:300]}
    out = (r.stdout or "").strip()
    try:
        data = json.loads(out) if out else {}
    except Exception:
        return {"error": f"反解失败：{(r.stderr or out)[:300]}"}
    if not data.get("ok"):
        return {"error": str(data.get("error") or (r.stderr or out) or "反解失败")[:300]}
    data["modes"] = load_lyric_modes(group)
    return data


def lyric_audio_fix(group: Path, mode: str) -> dict:
    """词行面板「🔧 应用偏移修复」：把裁判差值写回 .lrc 时间戳（lyric-fix.mjs 先留档再改），
    状态表的键跟着迁移。uniform 用汇总的 shift（裁判判恒定才给得出），lines 用逐行明细。

    差值旧了（.lrc/谱面/跳过在跑完裁判后又动过）一律拒绝：旧数字不该写回。
    键迁移覆盖这首歌的所有谱组（不只面板开着的这组）：键＝「百分秒|文本」，戳挪了键就变，
    不迁的话人工「跳过/固定」全成孤儿。新键已有人工条目就保留它（同戳撞车，极小概率）。"""
    song = group.parent.name
    au = a_stats(song)
    if not au or not au.get("ok"):
        return {"error": "这一首还没跑出音频裁判的数：先点页头「⏱ 音频裁判」"}
    with _A_SCAN_LOCK:
        scanning = _a_scan["running"] and _a_scan["song"] in ("", song)
    if scanning:
        return {"error": "音频裁判正在跑，等它结束再修"}
    lrc = find_lrc(song)
    if not lrc:
        return {"error": f"「{song}」找不到 .lrc"}
    try:
        updated = max((p.stat().st_mtime for p in group.parent.glob("*/score.jp")), default=0.0)
        stale = max(updated, Path(lrc).stat().st_mtime) > au.get("at", 0) or audio_skip_stale(song, au)
    except OSError:
        stale = True
    if stale:
        return {"error": "差值是旧的（跑完之后 .lrc、谱面或跳过状态又改过）：先重跑「⏱ 音频裁判」再修"}
    args = [node_bin(), str(HERE / "lyric-fix.mjs"), lrc, "--mode", mode]
    if mode == "uniform":
        shift = au.get("shift")
        if not isinstance(shift, (int, float)):
            return {"error": f"这份裁判没给整体偏移（{au.get('verdict') or au.get('kind')}）：用「局部分句」逐行修"}
        args += ["--shift", str(shift)]
    else:
        lines = a_lines_file(song)
        if not lines:
            return {"error": "逐行明细不在了（.lrc-audio-lines 被清过？）：重跑「⏱ 音频裁判」再修"}
        if not au.get("usable"):
            return {"error": "没有过门的行，局部分句无从修起"}
        args += ["--audio", str(lines)]
    kana = ROOT / song / "kana.lab"
    if kana.is_file():
        args.append(str(kana))
    try:
        r = subprocess.run(args, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=60)
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"[:300]}
    out = (r.stdout or "").strip()
    try:
        data = json.loads(out) if out else {}
    except Exception:
        return {"error": f"修复结果读不出来：{(r.stderr or out)[:300]}"}
    if data.get("error"):
        return {"error": str(data["error"])[:300]}
    if not data.get("ok"):
        return {"error": f"修复没跑成：{(r.stderr or out)[:300]}"}
    key_map = data.get("keyMap") or {}
    migrated = 0
    if key_map:
        with _L_MODES_LOCK:
            for g in sorted(group.parent.iterdir()):
                if not g.is_dir():
                    continue
                modes = load_lyric_modes(g)
                hits = [(k, key_map[k]) for k in modes if k in key_map and key_map[k] != k]
                if not hits:
                    continue
                for k, nk in hits:
                    entry = modes.pop(k)
                    modes.setdefault(nk, entry)
                    migrated += 1
                save_lyric_modes(g, modes)
    return {"ok": True, "mode": mode, "changed": data.get("changed", 0),
            "clamped": data.get("clamped", 0), "conflicts": data.get("conflicts", 0),
            "backup": data.get("backup"), "migrated": migrated, "lrc": Path(lrc).name}


def _node_stdin(text: str) -> bytes:
    """把 .jp 脚本交给 node 的 stdin：一律 bytes，并统一成 LF。

    subprocess 的 text=True 在 Windows 上写 stdin 会按 os.linesep 把 LF 翻成 CRLF，
    本来就是 CRLF 的 score.jp 就成了「双 CR + LF」—— jpFun 会把 H.title / H.author /
    H.subtitle / H.signature 等页头字段当成同一行文本流，整排字挤在页顶。
    Linux 的 os.linesep 是 LF，不会触发，所以这毛病只在 Windows 偶发。
    统一成 LF 还让网页「首次编译」（fetch 原文）与「重新渲染」（textarea 已规范化）输入一致。
    """
    return (text or "").replace("\r\n", "\n").replace("\r", "\n").encode("utf-8")


def _node_text(raw: bytes) -> str:
    """node 的 stdout / stderr 自己按 UTF-8 解，不再走 text=True 的换行转换。"""
    return (raw or b"").decode("utf-8", "replace")


def strip_lyrics(text: str) -> dict:
    """剥掉脚本里的 `L:` 歌词行与注音的 `@down({音}, @ruby("漢"))` 包裹。

    走 compile.mjs（与网页配词同一套词法扫描），不在 Python 里另写正则：
    宿主里可能嵌着 `@up({…}, @chord("G#m7(9)"))`，按花括号配对才剥得干净。"""
    try:
        r = subprocess.run(
            [node_bin(), str(HERE / "compile.mjs"), "--strip-lyrics"], cwd=SHEET2JP,
            input=_node_stdin(text), capture_output=True, timeout=120,
        )
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"[:300]}
    out = _node_text(r.stdout).strip()
    try:
        data = json.loads(out) if out else {}
    except Exception:
        return {"error": f"解除结果读不出来：{(_node_text(r.stderr) or out)[:300]}"}
    if data.get("error"):
        return {"error": str(data["error"])[:300]}
    return data


def freeze_lyrics(group: Path, op: str, lyric_voice: str, solfa: bool = False) -> dict:
    """「📌 固化」把这次注入的唱词真写进 score.jp；「✂ 解除」删掉 `L:` 行回到现场注入。

    固化之后 🎤 配词 不再重算（盘上的 `L:` 就是真相，网页不重复配词），
    可以直接在脚本里改那行 `{字} {字}` 逐槽微调，再走 💾 保存并重排；
    词行状态表留在原地：预览、带词导出、再次固化按它走，音频裁判按「固定调简谱」那组的跳过备料；
    从音频重新转写/补排默认不带这张表
    （CLI 要显式给 `--lyric-lines` 才会重放）。
    解除连注音小字一起撤：`@down({音}, @ruby("漢"))` 还原成那颗音，
    下次固化按当前 kana.lab 重挂（lab 删了就回到汉字成槽、不挂小字；
    但 `.lrc` 行内自带 `漢(かな)` 括号读音的歌除外——括号优先于 lab，见 kana_off）。"""
    jp = group / "score.jp"
    if not jp.is_file():
        return {"error": "这一组没有 score.jp"}
    if op == "unfreeze":
        text = jp.read_text(encoding="utf-8")
        stripped = strip_lyrics(text)
        if stripped.get("error"):
            return stripped
        kept = stripped["source"]
        if kept == text:
            return {"ok": True, "changed": False,
                    "note": "谱面上没有 L: 歌词行，也没有注音小字，不用解除"}
        bak = bak_name(jp)
        bak.write_text(text, encoding="utf-8", newline="\n")
        jp.write_text(kept, encoding="utf-8", newline="\n")
        return {"ok": True, "changed": True, "backup": bak.name,
                "lyricLines": stripped.get("lyricLines", 0),
                "rubyRemoved": stripped.get("rubyRemoved", 0),
                "je": rebuild_je(jp), "render": render_group(group, ["svg", "png", "pdf"])}
    tmp = Path(tempfile.mkdtemp(prefix="score-freeze-"))
    try:
        dest = tmp / "score.jp"
        prep = lyric_script_copy(group, dest, lyric_voice, replace=True, solfa=solfa)
        if prep.get("error"):
            return prep
        new = dest.read_text(encoding="utf-8")
        old = jp.read_text(encoding="utf-8")
        if new == old:
            return {"ok": True, "changed": False, "note": "谱面上的词已经和这次注入的一样，不用重写"}
        bak = bak_name(jp)
        bak.write_text(old, encoding="utf-8", newline="\n")
        jp.write_text(new, encoding="utf-8", newline="\n")
        return {"ok": True, "changed": True, "backup": bak.name,
                "je": rebuild_je(jp), "render": render_group(group, ["svg", "png", "pdf"])}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def lyric_script_copy(group: Path, dest: Path, lyric_voice: str, replace: bool = False,
                      solfa: bool = False) -> dict:
    """按网页预览同一套配词（.lrc + downbeat/structure/kana + 声部 + 词行状态）写一份带词的脚本副本。

    cli.mjs 的 `.jp` 位图路径不认歌词通道（`--lyrics` 只在转写目录那条链上生效），
    所以带词导出先用 compile.mjs 把词补进脚本，再拿这份副本去渲染。
    `replace=True` 给「📌 固化」重做时用：先剥掉谱上已有的 `L:` 再按当前状态重配。
    `solfa=True` 给「🎵 补唱名」用：这时可以没有 .lrc（空槽按起音补十二音唱名）。"""
    song = group.parent.name
    lrc = find_lrc(song)
    if not lrc and not solfa:
        return {"error": f"「{song}」找不到 .lrc：放进歌曲目录，"
                         "或先用「🎵 原曲」定位源音频，把同名 .lrc 放在它旁边"}
    args = [node_bin(), str(HERE / "compile.mjs"), "--emit-jp", str(dest)]
    if lrc:
        args += ["--lrc", lrc]
    if solfa:
        args.append("--solfa")
    for lab in ("downbeat", "structure", "kana"):
        p = ROOT / song / f"{lab}.lab"
        if p.is_file():
            args += [f"--{lab}", str(p)]
    voice = str(lyric_voice or "").strip()[:60]
    if voice:
        args += ["--lyric-voice", voice]
    modes = lyric_modes_path(group)
    if modes.is_file():
        args += ["--lyric-lines", str(modes)]
    if replace:
        args.append("--lyric-replace")
    r = subprocess.run(args, cwd=SHEET2JP,
                       input=_node_stdin((group / "score.jp").read_text(encoding="utf-8")),
                       capture_output=True, timeout=180)
    out = _node_text(r.stdout).strip()
    data = json.loads(out) if out else {}
    if not data.get("ok"):
        return {"error": f"配词失败：{data.get('error') or _node_text(r.stderr).strip()[:300]}"}
    return {"ok": True, "lyricLines": data.get("lyricLines")}




def render_group(group: Path, formats: list, lyric: bool = False, lyric_voice: str = "",
                 solfa: bool = False) -> dict:
    """按盘上的 score.jp 重排简谱位图（svg/png/pdf）：与转写时同一条渲染链，不重跑模型。

    lyric=True 是「带词导出」：渲染的是配好词的临时副本，产物另存 score-词-N.*，
    无词的 score-N.* 保持原样（预览里「配词」开关开着时才走这条）。
    五线谱只在网页简谱预览里实时渲染，不再额外生成独立的「五线谱」谱组。"""
    jp = group / "score.jp"
    if not jp.is_file():
        return {"error": "这一组没有 score.jp"}
    wanted = [f for f in formats if f in ("svg", "png", "pdf")] or ["svg"]
    tmp = Path(tempfile.mkdtemp(prefix="score-lyric-")) if lyric else None
    src = (tmp / "score.jp") if tmp else jp
    try:
        if tmp:
            prep = lyric_script_copy(group, src, lyric_voice, solfa=solfa)
            if prep.get("error"):
                return prep
        r = subprocess.run([node_bin(), str(SHEET2JP / "dist" / "cli.mjs"), str(src),
                            "-f", ",".join(wanted), "--python", staff_python()],
                           cwd=SHEET2JP, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=1800)
        log = (r.stdout or "")
        if r.stderr:
            log += "\n" + r.stderr
        if r.returncode != 0:
            return {"error": f"cli 退出码 {r.returncode}\n{log[-1500:]}"}
        if tmp:
            # cli 的位图固定写在 .jp 旁边，所以渲染在临时目录里完成后再搬回谱组
            # （用 shutil.move：临时目录可能在另一个文件系统上，Path.replace 会跨设备失败。
            #   不分页的组出的是 score.svg 这种没有横杠的名字，所以 glob 用 score*）
            for p in sorted(tmp.glob("score*")):
                if p.suffix.lstrip(".") in wanted:
                    shutil.move(str(p), str(group / (LYRIC_PREFIX + p.name[len("score"):])))
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"[:300]}
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
    side = bool(tmp)
    files = sorted(p.name for p in group.iterdir()
                   if p.name.startswith("score") and p.suffix in (".svg", ".png", ".pdf")
                   and p.name.startswith(LYRIC_PREFIX) == side)
    raster = next((ln.strip() for ln in log.splitlines() if "PNG/PDF 渲染失败" in ln), "")
    return {"ok": True, "files": files, "lyric": side, "rasterError": raster,
            "log": log[-1500:]}


def shift_group_octave(group: Path, shift: int) -> dict:
    """把这一组谱整体移 N 个八度：改的是 score.jp 本身（音符尾部的 ,/' 记号），
    所以 score.je.txt 与 svg/png/pdf 都会跟着变。report.json 的 octaveShift 同步加 N——
    以后补五线谱时 song_octave() 读的就是它，不改就会把旧八度又套回去。"""
    jp = group / "score.jp"
    if not jp.is_file():
        return {"error": "这一组没有 score.jp：八度只能改有脚本的谱组"}
    try:
        r = subprocess.run([node_bin(), str(SHEET2JP / "dist" / "cli.mjs"), str(jp),
                            "--shift-octave", str(shift), "-f", "je,svg,png,pdf",
                            "--python", staff_python()],
                           cwd=SHEET2JP, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=1800)
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"[:300]}
    log = (r.stdout or "") + (("\n" + r.stderr) if r.stderr else "")
    if r.returncode != 0:
        return {"error": f"cli 退出码 {r.returncode}\n{log[-1500:]}"}
    rep = group / "report.json"
    try:
        data = json.loads(rep.read_text(encoding="utf-8"))
        old = data.get("octaveShift")
        if isinstance(old, int) and not isinstance(old, bool):
            data["octaveShift"] = old + shift
            rep.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    files = sorted(p.name for p in group.iterdir()
                   if p.name.startswith("score") and p.suffix in (".svg", ".png", ".pdf"))
    raster = next((ln.strip() for ln in log.splitlines() if "PNG/PDF 渲染失败" in ln), "")
    return {"ok": True, "shift": shift, "files": files, "rasterError": raster, "log": log[-1500:]}


def song_summary(d: Path, sources: dict | None = None, full: bool = True,
                 info_map: dict | None = None, lrc_ctx: dict | None = None) -> dict | None:
    """一首歌的概览。full=False 只给组名（曲库列表用）：省下每个谱组一次
    iterdir + 3 次 exists，172 首 817 组实测 0.45s→0.18s；翻页用的文件名由
    /api/song（full=True）给，列表里没人读这些字段。"""
    groups = {}
    jp_mtimes: list[float] = []
    for sub in sorted(d.iterdir()):
        if not sub.is_dir() or sub.name.startswith(SKIP_PREFIX):
            continue
        if not full:
            # 「这组到底有没有产物」用两个必然存在的文件代替整目录列举：
            # 有简谱的组有 score.jp，五线谱只有 staff.abc。
            # 整目录列举去掉后如果不补这一刀，转写失败留下的空目录也会被算进组数。
            try:
                jp_mtimes.append((sub / "score.jp").stat().st_mtime)
            except OSError:
                if not (sub / "staff.abc").exists():
                    continue
            groups[sub.name] = {}
            continue
        # 带词导出（score-词-N.*）不列进 pages：否则大图/翻页会把两套版面混在一起
        pages = sorted(p.name for p in sub.iterdir()
                       if (p.suffix == ".svg" or p.suffix == ".png")
                       and not p.name.startswith(LYRIC_PREFIX))
        # 旧版本留下的口琴谱 / 独立五线谱谱组照样展示（哪怕只有 staff.abc）
        if not pages and not (sub / "staff.abc").exists() and not (sub / "score.jp").exists():
            continue
        groups[sub.name] = {
            "pages": pages,
            "hasReport": (sub / "report.json").exists(),
            "hasJp": (sub / "score.jp").exists(),
            "hasJe": (sub / "score.je.txt").exists(),
        }
        # 重切版本谱组自带 recut.json（版本号 + 对应版本目录）；普通谱组没有这份文件。
        rj = sub / "recut.json"
        if rj.is_file():
            try:
                rec = json.loads(rj.read_text(encoding="utf-8"))
            except Exception:
                rec = None
            if isinstance(rec, dict) and rec.get("version"):
                groups[sub.name]["recut"] = rec
    if not groups:
        return None
    duration = None
    tags: dict[str, str] = {}
    result = d / "result.json"
    if result.exists():
        try:
            r = json.loads(result.read_text(encoding="utf-8"))
            duration = r.get("duration_seconds")
            # 转写时 ffprobe 读进 result.json 的标签（换过音源就是旧的，优先级低于当前源）
            tags = {k: str(r[k]).strip() for k in ("title", "artist") if r.get(k)}
        except Exception:
            pass
    if sources is None:
        sources = load_audio_sources()
    # 显示名跟着当前源音频走；源音频没标签（或不在本机）才退回转写时的标签，
    # 再退回清洗过的目录名。目录原名留给前端做悬停提示。
    atags = audio_tags_of(audio_source_of(sources, d.name))
    title = atags.get("title") or tags.get("title", "")
    artist = atags.get("artist") or tags.get("artist", "")
    # 一点标签都没有的歌（自己转的 flac/mp3 很常见）：目录名就是「艺人 - 歌名」，
    # 这里补一次切分，卡片上只留歌名，艺人顺手填进 artist 槽。
    if not title and not artist:
        guess_artist, guess_title = split_artist_title(d.name)
        title, artist = guess_title, guess_artist
    # 手动修改的歌曲信息优先于音频标签 / 转写结果 / 目录名；存看板，不改原文件
    if info_map is None:
        info_map = load_board().get("info", {})
    override = info_map.get(d.name) if isinstance(info_map, dict) else None
    if isinstance(override, dict):
        override_title = _clean_song_info_text(override.get("title"))
        if override_title and "title" in override:
            title = override_title
        if "artist" in override:
            artist = _clean_song_info_text(override.get("artist"))
    # 启动页用的真实元数据：最近更新时间（各组的 score.jp）+ 调性/音符数
    # lite 分支上面已经 stat 过 score.jp，直接用那份，不再跑第二趟
    updated = max(jp_mtimes, default=0.0)
    if full:
        for name in groups:
            try:
                # 一次 stat 就够：先 exists() 再 stat() 等于每个谱组多跑一趟元数据
                updated = max(updated, (d / name / "score.jp").stat().st_mtime)
            except OSError:
                pass
    meta = {}
    rep = d / "固定调简谱" / "report.json"
    if rep.exists():
        try:
            r = json.loads(rep.read_text(encoding="utf-8"))
            meta = {"key": r.get("key"), "notes": r.get("notes"), "bars": r.get("bars")}
        except Exception:
            pass
    # 创建时间＝最后一次转写产出的时间。这台机器上产物根是 fuseblk，birth time 拿不到
    # （stat --printf=%w 出 "-"，Python 也没有 st_birthtime），只能退到 mtime：
    # result.json 是转写收尾才写的，缺了才看 beat.lab。只 stat 这两个固定候选
    # （实测 166 首 64ms），递归找最早文件要 ~550ms，不值。
    created = 0.0
    for cand in ("result.json", "beat.lab"):
        try:
            created = (d / cand).stat().st_mtime
            break
        except OSError:
            continue
    return {
        "name": d.name,
        "stem": d.name.endswith(STEM_SUFFIX),
        "title": title or pretty_song_name(d.name),
        "artist": artist,
        "groups": groups,
        "hasAudio": (d / "piano_mix.wav").exists(),
        "duration": duration,
        "updated": updated,
        "created": created,
        "lyrics": lyrics_of(d.name, updated, sources, lrc_ctx=lrc_ctx),
        "chords": chords_of(d.name),
        "genres": genres_of(d.name),
        **meta,
    }


_SONGS_INDEX_LOCK = threading.RLock()
_SONGS_INDEX_CACHE: dict = {"at": 0.0, "data": None}
_SONGS_INDEX_TTL = 30.0


def songs_index(force: bool = False) -> list:
    """曲库列表（/api/songs）。一首歌 = 一次歌目录列举 + 每组一次 stat +
    result.json/report.json 各一次 + 若干 exists，全在等文件系统往返而不是等 CPU；
    产物攒到 817 组后串行就是半秒。4 个线程并发实测 3.3×（NTFS/fuseblk 上尤其明显）。
    executor.map 保序，所以列表仍按目录名排。
    结果缓存 30 秒：切页/重载页面不用每次把几百首歌的文件系统重新扫一遍；
    页面上的「刷新曲库」和写操作后刷新会带 force=True 绕过缓存，服务启动时后台预热。"""
    with _SONGS_INDEX_LOCK:
        cache = _SONGS_INDEX_CACHE
        if not force and cache["data"] is not None and time.monotonic() - cache["at"] < _SONGS_INDEX_TTL:
            return cache["data"]
        sources = load_audio_sources()
        info_map = load_board().get("info", {})
        dirs = [d for d in sorted(ROOT.iterdir())
                if d.is_dir() and not d.name.startswith(".")]
        # 跳过 . 开头的目录：.uploads/（待转写的音频）、.trash/（编辑模式删掉的谱面组）。
        # 回收目录里的条目本身带 svg/png 子目录，不挡的话会被当成一首歌列进曲库。
        lrc_ctx: dict = {}  # 单次扫描内共享：同一专辑目录只 stat 一次
        with ThreadPoolExecutor(max_workers=4) as ex:
            result = [s for s in ex.map(
                lambda d: song_summary(d, sources, full=False, info_map=info_map, lrc_ctx=lrc_ctx),
                dirs) if s]
        cache.update(at=time.monotonic(), data=result)
        return result


def warm_songs_index() -> None:
    """服务启动后台预热曲库缓存，别让第一口 /api/songs 冻在磁盘冷读上。"""
    try:
        songs_index(force=True)
    except Exception as e:
        print(f"[songs] 预热失败（不影响使用）：{type(e).__name__}: {e}", flush=True)


# ---- 导入外来 .jp/.jpfun（网页「📄 导入简谱」与命令行同一份实现）----
_IMPORT_LOCK = threading.Lock()


def import_jp_module():
    """按需加载同目录的 import_jp：它只用标准库，放函数里免得启动时多一次导入。"""
    if str(HERE) not in sys.path:
        sys.path.insert(0, str(HERE))
    import import_jp
    return import_jp


def _conflict_mode(body: dict) -> str | None:
    """同名谱组已在时怎么办：skip（默认，返回 conflict 给前端问人）/ overwrite / rename。"""
    m = str(body.get("onConflict") or "skip")
    return m if m in ("skip", "overwrite", "rename") else None


def import_jp_apply(body: dict) -> dict:
    """POST /api/import-jp：把服务端某个路径下的脚本规范化进产物根。
    路径由网页文件浏览器选（与转写选音频同一套浏览能力），不接收上传字节。"""
    p = str(body.get("path") or "").strip()
    if not p:
        return {"ok": False, "error": "要给一个 .jp / .jpfun 文件或目录路径"}
    # 3C 来源授权：来源统一 expanduser+resolve 后判定，且交给 import_paths 的必须是同一规范化路径。
    # 授权根只来自静态配置根 / 服务端 Grant 记录；文件 Grant 只允许该文件，目录 Grant 才递归真实子树。
    # 不接受浏览器自报 roots；nonce 经请求头 X-Select-Nonce 传入。
    try:
        src = Path(p).expanduser().resolve(strict=False)
    except (OSError, ValueError, RuntimeError):
        return {"ok": False, "error": "来源路径无法解析"}
    static_roots = list(ALLOWED_STATIC_ROOTS)
    grant_roots: list[str] = []
    grant_files: list[str] = []
    nonce = (body.get("_nonce") or "").strip()
    # 静态根优先：来源已在静态授权内就不碰 nonce（不消费无关 Grant）。
    # 只有静态根之外的来源才使用 Grant，并绑定服务端当前平台（普通交互选择不绑音源登记版本；
    # platform/version 双绑定只用于登记音源授权，属 audio-source 专项，不在此扩展）。
    if nonce and not is_path_allowed(src, use_audio_sources=False):
        # 原子 helper：锁内校验(有效/撤销/session/Op/platform/路径)→快照→消费 nonce。
        snap = selection_authorize_import(nonce, src, platform=sys.platform)
        if snap is not None:
            grant_roots, grant_files = snap
    # 本机授权过的目录（设置页「选择目录并授权」/ 本机选文件带出来的父目录）也当递归根：
    # 用户在系统对话框里亲手选的目录，导入其中的脚本是同一份只读授权。
    grant_roots.extend(r for r in _picked_dirs() if r not in grant_roots)
    auth = import_jp_module().authorized_for_import(
        src, static_roots=static_roots, grant_roots=grant_roots, grant_files=grant_files)
    if auth is None:
        return {"ok": False, "error": "来源路径不在授权范围内"}
    src, root_entries = auth
    with _Q_LOCK:
        busy = any(j["status"] in ("running", "queued") for j in JOBS)
    if busy:
        return {"ok": False, "error": "还有转写任务在跑，等它结束再导入"}
    with _A_SCAN_LOCK:
        if _a_scan["running"]:
            return {"ok": False, "error": "音频裁判还在跑，等它结束再导入"}
    mode = _conflict_mode(body)
    if mode is None:
        return {"ok": False, "error": "onConflict 只支持 skip / overwrite / rename"}
    if not _IMPORT_LOCK.acquire(blocking=False):
        return {"ok": False, "error": "已有一个导入在跑，等它结束"}
    try:
        mod = import_jp_module()
        return mod.import_paths([str(src)], ROOT, force=bool(body.get("force")),
                                dry_run=bool(body.get("dryRun")),
                                name=str(body.get("name") or "").strip(),
                                root_entries=root_entries, on_conflict=mode)
    finally:
        _IMPORT_LOCK.release()


def import_jp_text_apply(body: dict) -> dict:
    """POST /api/import-jp-text：网页里直接粘贴 .jp / .jpfun 全文导入。

    与 /api/import-jp 走同一个 render 链，只是来源从「盘上某个路径」换成「请求体里的文本」：
    不用先存成文件、不用挑路径、也不用来源授权（内容不进授权判定，落点永远是产物根下的新谱组）。
    """
    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        return {"ok": False, "error": "粘贴的内容是空的"}
    if "\x00" in text:
        return {"ok": False, "error": "内容里有 NUL 字节，不像是文本脚本"}
    if len(text) > IMPORT_TEXT_MAX:
        return {"ok": False, "error": f"内容太长（{len(text)} 字符，上限 {IMPORT_TEXT_MAX}）"}
    name = str(body.get("name") or "").strip()
    with _Q_LOCK:
        busy = any(j["status"] in ("running", "queued") for j in JOBS)
    if busy:
        return {"ok": False, "error": "还有转写任务在跑，等它结束再导入"}
    with _A_SCAN_LOCK:
        if _a_scan["running"]:
            return {"ok": False, "error": "音频裁判还在跑，等它结束再导入"}
    mode = _conflict_mode(body)
    if mode is None:
        return {"ok": False, "error": "onConflict 只支持 skip / overwrite / rename"}
    if not _IMPORT_LOCK.acquire(blocking=False):
        return {"ok": False, "error": "已有一个导入在跑，等它结束"}
    try:
        return import_jp_module().import_text(text, ROOT, force=bool(body.get("force")),
                                              name=name, on_conflict=mode)
    finally:
        _IMPORT_LOCK.release()


def lyric_flags(song: str, body: dict) -> tuple[list[str], str | None]:
    """按曲名把歌词要用的文件解析成 compile.mjs 的命令行参数。

    「🎤 配词」开着（`lyrics=auto`）才找 .lrc；「🎵 补唱名」开着（`solfa`）追加 `--solfa`，
    这时没有 .lrc 也能跑（整条 `L:` 按起音补唱名）。
    服务器只认曲名、路径一律自己解析，浏览器传进来的路径一概不用——见 /api/compile、/api/staff。
    找不到 .lrc 时返回一句提示，前端把它当「没配上词」显示。"""
    want_lrc = body.get("lyrics") == "auto"
    solfa = body.get("solfa") is True
    if not want_lrc and not solfa:
        return [], None
    args: list[str] = []
    if want_lrc:
        lrc = find_lrc(song)
        if lrc:
            args = ["--lrc", lrc]
            # 完整单旋律（Vocal+Ins 合并）里器乐段不能占词：把人声 lab 的区间一并传过去
            vlab = ROOT / song / "melody_vocal.lab"
            if vlab.is_file():
                args += ["--vocal-lab", str(vlab)]
        elif not solfa:
            return [], (f"没找到「{song}」的 .lrc：放进歌曲目录；"
                        "或先用「🎵 原曲」定位源音频，把同名 .lrc 放在它旁边")
    if solfa:
        args.append("--solfa")
    for name, flag in (("downbeat.lab", "--downbeat"), ("structure.lab", "--structure"), ("kana.lab", "--kana")):
        p = ROOT / song / name
        if p.is_file():
            args += [flag, str(p)]
    voice = str(body.get("lyricVoice") or "").strip()[:60]
    if voice:
        args += ["--lyric-voice", voice]
    # 这一组有词行状态表就带上：预览、带词导出、五线谱的唱词都按人工的决定走
    modes = lyric_modes_path(group_of(body.get("path"))) if group_of(body.get("path")) else None
    if modes is not None and modes.is_file():
        args += ["--lyric-lines", str(modes)]
    return args, None


def chord_flags(song: str, body: dict, taken: list[str]) -> list[str]:
    """按曲名把「🎹 和弦」要用的文件解析成 compile.mjs 的命令行参数。

    `chords=off` 只剥不挂（预览「不显示和弦」，不给也是这个默认）、`chords=lab` 剥掉再按本曲
    `chord.lab` 现挂；给 `disk` 才返回空参数——compile.mjs 不碰和弦，按盘上脚本原样渲染。
    只有 /api/compile、/api/staff 这两条预览链会用到它：固化与带词导出
    （`lyric_script_copy` → `--emit-jp`）一概不传，和弦改了也不落到盘上的 score.jp。
    浏览器只传曲名，路径一律在这里自己解析，和 `lyric_flags` 同一条规矩。
    `taken` 是 `lyric_flags` 已经给过的参数：`--downbeat` 两边用的是同一个文件，别重复传。
    缺 `chord.lab`（或只有 N／无和弦标记的空壳）不在这里报错，直接把 `--chords lab`
    不带路径交给 compile.mjs，它会在结果的 `chords.reason` 里说清楚——前端只看一处。"""
    mode = str(body.get("chords") or "off")
    if mode not in ("off", "lab"):
        return []
    args: list[str] = ["--chords", mode]
    if mode == "lab":
        lab = ROOT / song / "chord.lab"
        if chord_lab_rows(lab):
            args += ["--chord-lab", str(lab)]
    for name, flag in (("key.lab", "--key-lab"), ("downbeat.lab", "--downbeat")):
        p = ROOT / song / name
        if p.is_file() and flag not in taken:
            args += [flag, str(p)]
    # 配词没开时也给小节网格一份词行戳：lab 比小节线多一行时，和弦与配词要用同一份参照
    # 判「头多一行 vs 末小节收口」（webbars.ts），否则两边判决不同、和弦比唱词错一节。
    # 配词开着时 taken 里已有 --lrc，compile.mjs 直接用它，不重复传。
    if mode == "lab" and "--lrc" not in taken:
        lrc = find_lrc(song)
        if lrc:
            args += ["--align-lrc", lrc]
        modes = lyric_modes_path(group_of(body.get("path"))) if group_of(body.get("path")) else None
        if modes is not None and modes.is_file() and "--lyric-lines" not in taken:
            args += ["--lyric-lines", str(modes)]
    voice = str(body.get("chordVoice") or "").strip()[:60]
    if voice:
        args += ["--chord-voice", voice]
    return args


def key_flags(song: str, taken: list[str]) -> list[str]:
    """五线谱预览的调号底稿：固定调脚本的 `1=` 恒为 C，真调只在
    `H.left: 原调` 与中途 `key.lab` 分段里。调号和「🎹 和弦」开不开无关，
    所以 /api/compile、/api/staff 无条件带上，不像 `chord_flags` 那样看模式。
    `taken` 是 `lyric_flags` 已经给过的参数：`--downbeat` 配词也在用，别重复传。"""
    args: list[str] = []
    for name, flag in (("key.lab", "--key-lab"), ("downbeat.lab", "--downbeat")):
        p = ROOT / song / name
        if p.is_file() and flag not in taken:
            args += [flag, str(p)]
    return args


_LRC_FIND_LOCK = threading.Lock()
_LRC_FIND_CACHE: dict = {}


def _audio_src_key():
    try:
        st = AUDIO_SRC.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _cache_find_lrc(name: str, entry: dict) -> None:
    with _LRC_FIND_LOCK:
        if len(_LRC_FIND_CACHE) >= 4096 and name not in _LRC_FIND_CACHE:
            _LRC_FIND_CACHE.clear()
        _LRC_FIND_CACHE[name] = entry


def _ctx_dir_mtime(path: Path, ctx: dict | None):
    """同一批曲库扫描里，同一个源音频目录（专辑目录）只 stat 一次；ctx 只在单次请求内存在。"""
    key = os.path.normcase(str(path))
    if ctx is not None:
        d = ctx.setdefault("dir_mtimes", {})
        if key in d:
            return d[key]
    try:
        m = path.stat().st_mtime_ns
    except OSError:
        m = None
    if ctx is not None:
        ctx["dir_mtimes"][key] = m
    return m


def _is_dir_link(p: Path) -> bool:
    """symlink 或 Windows 目录联接点（junction）：两者都可能把单段子目录带到 ROOT 外，不能走免 resolve 快路。"""
    try:
        if p.is_symlink():
            return True
    except OSError:
        return True
    try:
        return bool(p.is_junction())
    except (AttributeError, OSError):
        return False


def find_lrc(name: str, sources: dict | None = None, ctx: dict | None = None) -> str | None:
    """找这首歌的歌词文件，顺序与 CLI 的 `--lyrics auto` 完全一致：
    ① 歌曲目录里的 `*.lrc`（取名字最小的那个）→ ② `audio_sources.json` 记的源音频同名 `.lrc`。
    `·stem双声部` 这类衍生条目在表里记的是原名，所以查表前先把后缀切掉（同样对齐 CLI）。
    路径只在这里解析，浏览器传进来的路径一概不用——见 /api/compile。
    `sources` 由批处理调用方传入，避免曲库列表为每首歌重复解析 audio_sources.json。
    曲库列表几百首歌会反复走这里，结果按（歌目录 mtime、登记表 mtime、源音频旁目录 mtime）
    做进程内缓存；命中时仍校验 lrc 末分量不是 symlink 且在，文件被删/换链接会立刻失效。
    `ctx` 是单次曲库扫描的临时缓存：多首歌共用同一个专辑目录时只 stat 一次。"""
    if not name:
        return None
    root_real = ROOT_REAL
    simple = "/" not in name and "\\" not in name and name not in (".", "..")
    if not simple or _is_dir_link(root_real / name):
        try:
            d = (root_real / name).resolve(strict=False)
        except (OSError, ValueError, RuntimeError):
            return None
        if root_real not in d.parents:
            return None
        return _find_lrc_uncached(d, name, sources)
    d = root_real / name
    try:
        dm = d.stat().st_mtime_ns
    except OSError:
        dm = None
    akey = _audio_src_key()
    with _LRC_FIND_LOCK:
        ent = _LRC_FIND_CACHE.get(name)
    if ent and ent["dm"] == dm and ent["audio_key"] == akey:
        cached = ent["path"]
        if cached is None:
            # 阴性结果：如果登记了源音频目录，目录 mtime 变了（比如补了 .lrc）就重查。
            adir = ent.get("album_dir")
            if not adir:
                return None
            if _ctx_dir_mtime(Path(adir), ctx) == ent.get("album_mtime"):
                return None
        elif ent.get("source"):
            try:
                if _ctx_dir_mtime(Path(ent["album_dir"]), ctx) == ent.get("album_mtime"):
                    lp = Path(cached)
                    if not lp.is_symlink() and lp.is_file():
                        return cached
            except OSError:
                pass
        else:
            lp = Path(cached)
            if not lp.is_symlink() and lp.is_file():
                return cached

    try:
        cands = sorted(p.name for p in d.iterdir() if p.suffix.lower() == ".lrc")
    except OSError:
        cands = []
    if cands:
        chosen = d / cands[0]  # 文件名最小者，选择规则不变
        # 末分量 symlink（含指向 ROOT 外）一律拒绝；普通文件且父目录已解析，路径就是 realpath。
        result = str(chosen) if (not chosen.is_symlink() and chosen.is_file()) else None
        _cache_find_lrc(name, {"dm": dm, "audio_key": akey, "path": result,
                               "source": False, "lrc": result, "album_dir": None,
                               "album_mtime": None})
        return result
    if sources is None:
        sources = load_audio_sources()
    src = audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name)
    result = None
    album_dir = None
    album_mtime = None
    if src:
        try:
            raw_src = Path(src).expanduser()
            # 登记音源的授权范围就是它自己 + 它所在目录（见 _audio_runtime_roots）：
            # 只需确认 realpath 没借 symlink 逃出登记时所在目录，不必为这一首歌重算全部登记根。
            parent_real = _ctx_parent_real(raw_src.parent, ctx)
            album_mtime = _ctx_dir_mtime(parent_real, ctx)
            album_dir = str(parent_real)
            src_real = raw_src.resolve(strict=False)
        except (OSError, ValueError, RuntimeError):
            src = ""
        if src and src_real.parent == parent_real:
            lrc = re.sub(r"\.[^./\\]+$", ".lrc", str(src_real))
            lrc_path = Path(lrc)
            # 拒绝末分量 symlink（含悬空 / 指向他处）；父目录已 realpath，普通文件路径即 realpath。
            if not lrc_path.is_symlink() and lrc_path.is_file():
                result = str(lrc_path)
    _cache_find_lrc(name, {"dm": dm, "audio_key": akey, "path": result,
                           "source": bool(result), "lrc": result,
                           "album_dir": album_dir, "album_mtime": album_mtime})
    return result


def _ctx_parent_real(parent: Path, ctx: dict | None) -> Path:
    key = os.path.normcase(str(parent))
    if ctx is not None:
        d = ctx.setdefault("parent_real", {})
        if key in d:
            return d[key]
    real = parent.resolve(strict=False)
    if ctx is not None:
        ctx["parent_real"][key] = real
    return real


def _find_lrc_uncached(d: Path, name: str, sources: dict | None = None) -> str | None:
    """非单段目录名 / 歌目录本身是 symlink 的少见路径：仍走逐次 resolve，不缓存。"""
    try:
        cands = sorted(p.name for p in d.iterdir() if p.suffix.lower() == ".lrc")
    except OSError:
        cands = []
    if cands:
        chosen = d / cands[0]
        if chosen.is_symlink() or not chosen.is_file():
            return None
        return str(chosen)
    if sources is None:
        sources = load_audio_sources()
    src = audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name)
    if not src:
        return None
    try:
        raw_src = Path(src).expanduser()
        parent_real = raw_src.parent.resolve(strict=False)
        src_real = raw_src.resolve(strict=False)
    except (OSError, ValueError, RuntimeError):
        return None
    if src_real.parent != parent_real:
        return None
    lrc_path = Path(re.sub(r"\.[^./\\]+$", ".lrc", str(src_real)))
    if lrc_path.is_symlink() or not lrc_path.is_file():
        return None
    return str(lrc_path)


# ---- 配词体检：首页卡片「词」标记的颜色来源 ----
# 颜色必须是真实配词结果，所以把每首歌的 .lrc 真的过一遍 attachLyrics（与网页 /api/compile
# 同一个 dist/weblyric.mjs、同一条链），数字缓存到产物根的隐藏文件。页面只读这份缓存，
# 拉曲库时不起 node；要更新就点首页「配词体检」（或等启动时自动补的那次）。
LYRIC_STATS = ROOT / ".lyric-stats.json"
LYRIC_MANIFEST = ROOT / ".lyric-scan-jobs.json"
_L_SCAN_LOCK = threading.Lock()
_l_scan = {"running": False, "error": None}
_l_stats_cache: dict = {"mtime": None, "data": {}}


def l_stats(name: str) -> dict | None:
    """读某一首歌的体检结果（按 .lyric-stats.json 的 mtime 缓存整份文件）"""
    try:
        mtime = LYRIC_STATS.stat().st_mtime
    except OSError:
        return None
    c = _l_stats_cache
    if c["mtime"] != mtime:
        try:
            c["data"] = json.loads(LYRIC_STATS.read_text(encoding="utf-8")).get("songs", {})
        except Exception:
            c["data"] = {}
        c["mtime"] = mtime
    return c["data"].get(name)


# ---- 音频裁判：卡片「音」标记的颜色来源 ----
# 「词」标记说的是歌词能不能挂到谱上，谱本身的时间轴准不准它不知道。音频裁判
# （sheet2jp/tools/lrc-tifa-align.py，用 TIFA 强制对齐量每行真正开口的时刻）答的是另一半：
# .lrc 的戳和录音对不对得上。那个脚本要 conda 环境和几分钟 CPU，不在服务端里起，
# 只读它落在产物根的汇总；跑的人少，改一页一页改，工作页上还有「只跑这一首」的入口。
LRC_AUDIO = ROOT / ".lrc-audio.json"
# 逐行明细（每句的戳、音频开口、差值、过没过门）：汇总里用 linesFile 记文件名，词行面板据此显示差值
LRC_AUDIO_LINES = ROOT / ".lrc-audio-lines"
_a_stats_cache: dict = {"mtime": None, "data": {}}


def a_stats(name: str) -> dict | None:
    """读某一首歌的音频裁判结果（按 .lrc-audio.json 的 mtime 缓存整份文件）；绝对路径不外泄"""
    try:
        mtime = LRC_AUDIO.stat().st_mtime
    except OSError:
        return None
    c = _a_stats_cache
    if c["mtime"] != mtime:
        try:
            c["data"] = json.loads(LRC_AUDIO.read_text(encoding="utf-8")).get("songs", {})
        except Exception:
            c["data"] = {}
        c["mtime"] = mtime
    st = c["data"].get(name)
    return {k: v for k, v in st.items() if k != "lrc"} if isinstance(st, dict) else None


def a_lines_file(name: str) -> Path | None:
    """这一首的逐行差值明细文件；没跑过、文件名不干净、文件被清了都回 None。

    路径只从汇总的 `linesFile` 拼（那是 lrc-tifa-align.py 写的裸文件名），
    浏览器传进来的任何路径都不参与，含斜杠的一律当没有。"""
    fn = str((a_stats(name) or {}).get("linesFile") or "")
    if not fn or "/" in fn or "\\" in fn or fn in (".", ".."):
        return None
    p = LRC_AUDIO_LINES / fn
    return p if p.is_file() else None


def audio_skip_stale(name: str, au: dict | None) -> bool:
    """人工「跳过」和裁判跑时用的不一样 → 这份数字旧了。裁判按「固定调简谱」那组的状态
    备料（扫描门槛就绑在这组），键直接从状态表拿——键本来就是 Node 算好的「百分秒|文本」，
    不用再过一遍 Node。旧汇总没记 skipped：现在有跳过才算旧，没有就不催重跑。"""
    if not au or not au.get("ok"):
        return False
    modes = load_lyric_modes(ROOT / name / "固定调简谱")
    cur = {k for k, v in modes.items() if isinstance(v, dict) and v.get("mode") == "skip"}
    rec = au.get("skipped")
    return bool(cur) if rec is None else set(rec) != cur


# ---- 音频裁判（TIFA）：只读跑 .lrc 戳 vs 源音频，写 .lrc-audio.json ----
TIFA_TOOL = SHEET2JP / "tools" / "lrc-tifa-align.py"
_tifa_paths = pcfg.resolve_tifa_paths(HERE.parent, os.environ, sys.platform, ai_root=AI_ROOT)
TIFA_REPO = _tifa_paths["repo"]
TIFA_MODEL = _tifa_paths["model"]
# Windows 没有 conda 时由 setup-tifa.cmd 建这个独立 venv（Linux 上也可用）
TIFA_VENV = _tifa_paths["venv"]
TIFA_SETUP_HINT = ("双击程序目录的 setup-tifa.cmd 装一次（约 2GB）" if IS_WIN
                   else "Linux 用 conda 环境 tifa（或设 TIFA_PY），Windows 跑程序目录的 setup-tifa.cmd")
_A_SCAN_LOCK = threading.RLock()
_A_SCAN_STATIC_FAIL = ("没有 .lrc", "audio_sources.json", "可用歌词行只有")
_a_scan = {"running": False, "error": None, "done": 0, "total": 0,
           "current": "", "started": 0.0, "force": False, "empty": False, "song": ""}

# ---- 可选：音频裁判复用本机 ROCm torch（Linux，零安装叠加层）----
# 开关由网页设置页（.settings.json）或环境变量 TIFA_ROCM 决定，设置文件优先。解释器仍是
# tifa 环境那份（CPU 轮子），只把 ROCm 环境里 torch 相关的包用 PYTHONPATH 顶到前面；
# TIFA 其余依赖照旧走 tifa 环境，两个环境都不改动。对齐器用 sys.executable 拉起 infer.py，
# 会继承这里的 env，所以整条链路都走同一份 ROCm torch。
# 实测（RX 6750 GRE / 12GB）：整首 257s，CPU 37s → GPU 16s，TextGrid 与逐行差值完全一致；
# 首次跑约 2 分钟 MIOpen 编译，显存峰值 10~12GB，别和转写/和弦并发。默认关，关着零影响。
TIFA_ROCM_ENV_ON = os.environ.get("TIFA_ROCM", "").strip().lower() in ("1", "true", "yes", "on")
TIFA_ROCM_OVERLAY = Path.home() / ".cache" / "xq-audit" / "tifa-rocm-overlay"
_TIFA_ROCM_LOCK = threading.Lock()
# 只覆盖 torch 及其 ROCm 运行时，不要把整个 site-packages 前置：那会把 numpy 降到 1.24，
# 与 tifa 环境里按 numpy 2 编译的 onnxruntime / numba 冲突。
_ROCM_DIRS = ("torch", "torchaudio", "torchgen", "functorch", "triton",
              "_rocm_sdk_core", "_rocm_sdk_libraries", "rocm_sdk", "rocm_sdk_core",
              "rocm_sdk_libraries", "rocm_bootstrap")
_ROCM_GLOBS = ("torch-*.dist-info", "torchaudio-*.dist-info", "triton-*.dist-info",
               "rocm-*.dist-info", "rocm_bootstrap-*.dist-info",
               "rocm_sdk_core-*.dist-info", "rocm_sdk_libraries-*.dist-info",
               "rocm_sdk_device_*.dist-info", "amd_torch_device_*.dist-info")


# ---- 网页设置（产物根下的 .settings.json）----
# 只存网页里真正改过的键；没写的键继续用进程环境变量当默认值。优先级
# 「设置文件 > 环境变量 > 内置默认」，这样「♻ 重启进程」不会把开关弹回去。
# 与 .board.json 同一套：锁 + 临时文件 + os.replace 原子写，写一半不留半截文件。
SETTINGS_FILE = ROOT / ".settings.json"
_SETTINGS_LOCK = threading.Lock()


def load_settings() -> dict:
    try:
        s = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if not isinstance(s, dict):
        return {}
    out = {}
    if isinstance(s.get("tifa_rocm"), bool):
        out["tifa_rocm"] = s["tifa_rocm"]
    if isinstance(s.get("tifa_rocm_site"), str):
        out["tifa_rocm_site"] = s["tifa_rocm_site"].strip()
    if isinstance(s.get("transcribe_gpu"), bool):
        out["transcribe_gpu"] = s["transcribe_gpu"]
    for key in (p2jcfg.SETTING_PY, p2jcfg.SETTING_PM2S):
        if isinstance(s.get(key), str) and s[key].strip():
            out[key] = s[key].strip()
    return out


def _save_settings(s: dict) -> None:
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = SETTINGS_FILE.with_name(SETTINGS_FILE.name + ".tmp")
    tmp.write_text(json.dumps(s, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, SETTINGS_FILE)


def settings_effective() -> dict:
    """当前真正生效的值 + 它来自哪里（设置页 / 环境变量 / 自动探测）。"""
    s = load_settings()
    env_site = os.environ.get("TIFA_ROCM_SITE", "").strip()
    env_tr_gpu = os.environ.get("TRANSCRIBE_GPU", "").strip().lower() in ("1", "true", "yes", "on")
    has_sw, has_site = "tifa_rocm" in s, "tifa_rocm_site" in s
    has_tr = "transcribe_gpu" in s
    p2 = p2jcfg.resolve_piano2jp(settings=s, environ=os.environ, platform=sys.platform)
    return {
        "tifa_rocm": s["tifa_rocm"] if has_sw else TIFA_ROCM_ENV_ON,
        "tifa_rocm_site": s.get("tifa_rocm_site", "") if has_site else env_site,
        "tifa_rocm_source": "settings" if has_sw else "env",
        "tifa_rocm_site_source": "settings" if has_site else ("env" if env_site else "auto"),
        "transcribe_gpu": s["transcribe_gpu"] if has_tr else env_tr_gpu,
        "transcribe_gpu_source": "settings" if has_tr else "env",
        "piano2jp_py": p2["py"],
        "piano2jp_py_source": p2["py_source"],
        "piano2jp_py_error": p2["py_error"],
        "piano2jp_pm2s_repo": p2["pm2s_repo"],
        "piano2jp_pm2s_repo_source": p2["pm2s_repo_source"],
        "piano2jp_pm2s_repo_error": p2["pm2s_repo_error"],
        "piano2jp_ready": p2["ready"],
    }


def settings_view() -> dict:
    s = load_settings()
    p2 = p2jcfg.resolve_piano2jp(settings=s, environ=os.environ, platform=sys.platform)
    return {
        "ok": True,
        "settings": s,
        "effective": settings_effective(),
        "env": {
            "platform": sys.platform,
            "isWin": IS_WIN,
            "root": str(ROOT),
            "settingsFile": str(SETTINGS_FILE),
            "tifaPy": tifa_python() or "",
            "rocmOverlay": str(TIFA_ROCM_OVERLAY),
            "envTifaRocm": TIFA_ROCM_ENV_ON,
            "envTifaRocmSite": os.environ.get("TIFA_ROCM_SITE", "").strip(),
            "transcribeGpuPy": str(transcribe_gpu_py() or ""),
            "envRefinedDevice": os.environ.get("REFINED_DEVICE", "").strip(),
            "piano2jpPy": str(p2["py_path"] or ""),
            "piano2jpPm2sRepo": str(p2["pm2s_repo_path"] or ""),
            "envPiano2jpPy": os.environ.get(p2jcfg.PY_ENV, "").strip(),
            "envPiano2jpPm2sRepo": (os.environ.get(p2jcfg.PM2S_ENV)
                                    or os.environ.get(p2jcfg.PM2S_ALIAS_ENV) or "").strip(),
            "envPiano2jpDevice": p2["device"],
            # 文件访问范围：browse / 试听 / 导入 / 打开位置的静态根（只读展示，不能在网页里改）
            "allowedRoots": [str(r) for r in ALLOWED_STATIC_ROOTS],
            "allowedRootsEnv": (os.environ.get("JP_ALLOWED_ROOTS") or "").strip(),
            "allowedRootsFile": str(FIXED_ROOTS_FILE),
            "allowedRootsState": fixed_roots_status(),
            "allowedRootsFixed": fixed_roots_view(),
            # E3 目录分离（只读展示）：代码之外的可写状态统一在 STATE_HOME / DATA_HOME
            "stateHome": str(STATE_HOME),
            "runtimeHome": str(RUNTIME_HOME),
            "dataHome": str(ROOT),
            "pathSep": os.pathsep,
        },
    }


def settings_apply(body: dict) -> dict:
    """设置页唯一的写入口：只认白名单键，改完整份回给前端（前端不做乐观更新）。"""
    op = str(body.get("op") or "save")
    with _SETTINGS_LOCK:
        s = load_settings()
        if op == "save":
            if "tifa_rocm" in body:
                v = body["tifa_rocm"]
                if not isinstance(v, bool):
                    r = settings_view(); r.update(ok=False, error="tifa_rocm 要是 true/false")
                    return r
                s["tifa_rocm"] = v
            if "tifa_rocm_site" in body:
                v = str(body["tifa_rocm_site"] or "").strip()
                if v and not Path(v).is_dir():
                    r = settings_view(); r.update(ok=False, error=f"site-packages 路径不存在：{v}")
                    return r
                if v:
                    s["tifa_rocm_site"] = v
                else:
                    s.pop("tifa_rocm_site", None)   # 留空＝交回自动探测
            if "transcribe_gpu" in body:
                v = body["transcribe_gpu"]
                if not isinstance(v, bool):
                    r = settings_view(); r.update(ok=False, error="transcribe_gpu 要是 true/false")
                    return r
                s["transcribe_gpu"] = v
            if "piano2jp_py" in body:
                v = str(body["piano2jp_py"] or "").strip()
                err = p2jcfg.validate_py_path(v) if v else ""
                if err:
                    r = settings_view(); r.update(ok=False, error=err)
                    return r
                if v:
                    s[p2jcfg.SETTING_PY] = v
                else:
                    s.pop(p2jcfg.SETTING_PY, None)
            if "piano2jp_pm2s_repo" in body:
                v = str(body["piano2jp_pm2s_repo"] or "").strip()
                err = p2jcfg.validate_pm2s_repo(v) if v else ""
                if err:
                    r = settings_view(); r.update(ok=False, error=err)
                    return r
                if v:
                    s[p2jcfg.SETTING_PM2S] = v
                else:
                    s.pop(p2jcfg.SETTING_PM2S, None)
            _save_settings(s)
        elif op == "reset":
            s = {}
            _save_settings(s)
        else:
            r = settings_view(); r.update(ok=False, error=f"不支持的 op：{op}")
            return r
        return settings_view()


def settings_probe() -> dict:
    """设置页「检测 GPU」：按当前生效设置真的叠一次环境，回报 torch / CUDA 版本。"""
    py = tifa_python()
    if not py:
        return {"ok": False, "error": f"没找到 TIFA 解释器：{TIFA_SETUP_HINT}"}
    if not settings_effective()["tifa_rocm"]:
        return {"ok": False, "error": "ROCm 开关当前是关的：先勾上并保存，再检测"}
    env, err = tifa_rocm_env(py)
    if err:
        return {"ok": False, "error": err}
    code = ("import json, torch; print(json.dumps({'torch': torch.__version__, "
            "'hip': torch.version.hip or '', 'cuda': torch.cuda.is_available(), "
            "'device': torch.cuda.get_device_name(0) if torch.cuda.is_available() else ''}))")
    r = subprocess.run([py, "-c", code], env=env, capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        return {"ok": False, "error": (r.stderr or r.stdout or "").strip()[-300:]}
    try:
        return {"ok": True, "probe": json.loads(r.stdout.strip().splitlines()[-1])}
    except Exception as e:
        return {"ok": False, "error": f"读不出检测输出：{e}"}


def settings_probe_refined() -> dict:
    """设置页「检测转写 GPU」：直接问辅助/主转写用的那个 GPU 解释器认不认卡。"""
    py = transcribe_gpu_py()
    if not py:
        return {"ok": False, "error": "没找到 GPU 解释器（REFINED_GPU_PY / venv-rocm10 / venv-rocm / conda envs/sheetsage2-gpu 都不存在）"}
    code = ("import json, torch; print(json.dumps({'torch': torch.__version__, "
            "'hip': torch.version.hip or '', 'cuda': torch.cuda.is_available(), "
            "'device': torch.cuda.get_device_name(0) if torch.cuda.is_available() else ''}))")
    try:
        r = subprocess.run([str(py), "-c", code], capture_output=True, text=True, timeout=180)
    except Exception as e:
        return {"ok": False, "error": f"调用 GPU 解释器失败：{e}"}
    if r.returncode != 0:
        return {"ok": False, "error": (r.stderr or r.stdout or "").strip()[-300:], "py": str(py)}
    try:
        p = json.loads(r.stdout.strip().splitlines()[-1])
    except Exception as e:
        return {"ok": False, "error": f"读不出检测输出：{e}", "py": str(py)}
    return {"ok": True, "probe": dict(p, py=str(py))}


def settings_probe_piano2jp() -> dict:
    """设置页「检测纯钢琴环境」：检查解释器能运行、关键模块可导入、PM2S 目录有效。"""
    res = piano2jp_resolution()
    py, repo = res["py_path"], res["pm2s_repo_path"]
    if not py:
        return {"ok": False, "error": res["py_error"] or "未配置纯钢琴双手谱 Python 解释器"}
    if not repo:
        return {"ok": False, "error": res["pm2s_repo_error"] or "未配置 PM2S 仓库",
                "py": str(py)}
    names = ("transkun", "numpy", "mido", "pretty_midi")
    code = ("import importlib.util as u, json; "
            f"print(json.dumps({{m: bool(u.find_spec(m)) for m in {names!r}}}))")
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8")
    try:
        r = subprocess.run([str(py), "-c", code], env=env, capture_output=True,
                           text=True, timeout=30)
    except Exception as e:  # noqa: BLE001 探测失败原因原样返回设置页
        return {"ok": False, "error": f"调用纯钢琴解释器失败：{e}",
                "py": str(py), "pm2sRepo": str(repo)}
    if r.returncode != 0:
        return {"ok": False, "error": (r.stderr or r.stdout or "").strip()[-300:],
                "py": str(py), "pm2sRepo": str(repo)}
    try:
        modules = json.loads(r.stdout.strip().splitlines()[-1])
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"读不出检测输出：{e}",
                "py": str(py), "pm2sRepo": str(repo)}
    missing = [name for name in names if not modules.get(name)]
    probe = {"py": str(py), "pm2sRepo": str(repo), "modules": modules,
             "device": res["device"]}
    if missing:
        return {"ok": False, "error": "解释器里缺少模块：" + ", ".join(missing),
                "py": str(py), "pm2sRepo": str(repo), "probe": probe}
    return {"ok": True, "probe": probe}


def tifa_python() -> str | None:
    """TIFA 解释器：TIFA_PY > conda 的 tifa 环境（Linux 主力）> setup-tifa.cmd 建的独立 venv。
    Windows 上没装 conda，靠最后这项。"""
    exe = "python.exe" if IS_WIN else "bin/python"
    cands = [os.environ.get("TIFA_PY"),
             str(Path.home().joinpath("miniconda3", "envs", "tifa", exe)),
             str(TIFA_VENV / ("Scripts/python.exe" if IS_WIN else "bin/python"))]
    for c in cands:
        if c and Path(c).is_file():
            return c
    return None


_TSUMUGI_PY_CACHE: dict = {"key": None, "at": 0.0, "py": None}
_TSUMUGI_PY_TTL = 30.0


def tsumugi_python() -> str | None:
    """Tsumugi-Chords 的解释器，挑法与两个启动器同一顺序：
    TSUMUGI_PY（显式给了就只认它，指错也不替它找别的）> 安装根的 tsumugi-venv
    > ~/sheetref/tsumugi-gpu > Refined venv（install 把包 --no-deps 装在里面）
    > conda 的 tsumugi 环境。结果短暂缓存：曲库列表里每首歌都要问一次，不能每首都去 stat 五个路径。"""
    env = os.environ.get("TSUMUGI_PY")
    key = (env, str(REFINED_ROOT), str(REFINED_PY), str(Path.home()), IS_WIN)
    now = time.monotonic()
    c = _TSUMUGI_PY_CACHE
    if c["key"] == key and now - c["at"] < _TSUMUGI_PY_TTL:
        return c["py"]
    if env:
        py = env if Path(env).is_file() else None
    else:
        cands = [REFINED_ROOT / "tsumugi-venv" / ("Scripts/python.exe" if IS_WIN else "bin/python"),
                 Path.home() / "sheetref" / "tsumugi-gpu" / ("Scripts/python.exe" if IS_WIN else "bin/python"),
                 REFINED_PY,
                 Path.home() / "miniconda3" / "envs" / "tsumugi" / ("Scripts/python.exe" if IS_WIN else "bin/python"),
                 Path.home() / "anaconda3" / "envs" / "tsumugi" / ("Scripts/python.exe" if IS_WIN else "bin/python")]
        py = next((str(p) for p in cands if p.is_file()), None)
    c.update(key=key, at=now, py=py)
    return py


def _tifa_rocm_site(py: str) -> tuple[Path | None, str]:
    """找 ROCm 环境的 site-packages：设置页 > TIFA_ROCM_SITE > 按 TIFA 解释器的 Python
    小版本在常见 conda envs 里挑。小版本必须一致——py3.11 的解释器叠不了 py3.12 的 torch。"""
    explicit = settings_effective()["tifa_rocm_site"]
    if explicit:
        p = Path(explicit)
        return (p, "") if p.is_dir() else (None, f"ROCm site-packages 不是目录：{p}")
    # Windows 没有符号链接权限、也不能跨卷做链接，改成在 TIFA 目录旁边单独装一份
    # （pip --no-deps --target）；同样要求 Python 小版本和 TIFA 解释器一致。
    if IS_WIN:
        cand = TIFA_VENV.parent / "rocm-torch312"
        if (cand / "torch").is_dir() and ((cand / "_rocm_sdk_core").is_dir()
                                          or (cand / "rocm_sdk_core").is_dir()):
            return cand, ""
        return None, (f"没找到 Windows 用的 ROCm 版 torch（找的是 {cand}）。装法：用 TIFA 的解释器 "
                       "pip install --target 该目录 --no-deps --index-url "
                       "https://rocm.nightlies.amd.com/whl-multi-arch/ torch rocm-sdk-core "
                       "rocm-sdk-libraries rocm（轮子的 cp 标签要和 TIFA 的 Python 小版本一致）")
    v = subprocess.run([py, "-c", "import sys; print(*sys.version_info[:2])"],
                       capture_output=True, text=True, timeout=30)
    bits = v.stdout.split() if v.returncode == 0 else []
    if len(bits) < 2:
        return None, f"读不出 TIFA 解释器的 Python 版本：{(v.stderr or '').strip()[-160:]}"
    tag = f"python{bits[0]}.{bits[1]}"
    found = []
    for base in ("miniconda3", "miniforge3", "anaconda3", "mambaforge"):
        root = Path.home() / base / "envs"
        if not root.is_dir():
            continue
        for env_dir in sorted(root.iterdir()):
            sp = env_dir / "lib" / tag / "site-packages"
            # _rocm_sdk_core 是 ROCm 轮子特有的（CPU 版 torch/version.py 也写着 hip=None）
            if (sp / "torch").is_dir() and (sp / "_rocm_sdk_core").is_dir():
                # 名字带 gpu/rocm 的优先：本机 sheetsage2-gpu 与 comfyui_env 都有 ROCm torch
                prio = 0 if re.search(r"gpu|rocm", env_dir.name, re.I) else 1
                found.append((prio, env_dir.name, sp))
    if not found:
        return None, (f"没找到 ROCm 版 torch 的 {tag} 环境；设 TIFA_ROCM_SITE 指向该环境的 "
                      "site-packages（要与 TIFA_PY 同 Python 小版本）")
    found.sort(key=lambda x: (x[0], x[1]))
    return found[0][2], ""


def tifa_rocm_env(py: str) -> tuple[dict | None, str]:
    """开关关着返回 (None, '')；开着返回 (子进程 env, '')，探测/校验失败返回 (None, 原因)。
    开关按「每批音频裁判开始时」读一次设置文件，运行中改设置对下一批生效。
    只给音频裁判的对齐器进程用，假名注音等其余子进程不受影响。"""
    if not settings_effective()["tifa_rocm"]:
        return None, ""
    with _TIFA_ROCM_LOCK:
        site, err = _tifa_rocm_site(py)
        if err:
            return None, err
        if IS_WIN:
            # Windows 建不了符号链接叠加（要权限、也不能跨卷），但那份目录本来就只装了
            # torch 与 rocm-sdk-*，直接前置到 PYTHONPATH 效果一样。有 numpy 就拒绝：
            # 前置会把 TIFA 自己按 numpy 2 编译的 onnxruntime / numba 顶掉。
            if (site / "numpy").exists():
                return None, (f"{site} 里有 numpy，前置会把 TIFA 自己的 numpy 顶掉；"
                              "用 pip install --no-deps --target 只装 torch 与 rocm-sdk-*")
            print(f"  TIFA ROCm（Windows）：{site} 前置到 PYTHONPATH", flush=True)
            env = os.environ.copy()
            parts = [p for p in env.get("PYTHONPATH", "").split(os.pathsep)
                     if p and p != str(site)]
            env["PYTHONPATH"] = os.pathsep.join([str(site), *parts])
        else:
            overlay = TIFA_ROCM_OVERLAY
            overlay.mkdir(parents=True, exist_ok=True)
            for old in overlay.iterdir():       # ROCm 轮子升级后旧链接会指空，每次重建
                if old.is_symlink():
                    old.unlink()
            names = [n for n in _ROCM_DIRS if (site / n).exists()]
            for pat in _ROCM_GLOBS:
                names += [p.name for p in site.glob(pat)]
            for n in dict.fromkeys(names):
                dst = overlay / n
                if not dst.is_symlink() and not dst.exists():
                    dst.symlink_to(site / n)
            print(f"  TIFA ROCm 叠加层：{site} -> {overlay}", flush=True)
            env = os.environ.copy()
            parts = [p for p in env.get("PYTHONPATH", "").split(os.pathsep)
                     if p and p != str(overlay)]
            env["PYTHONPATH"] = os.pathsep.join([str(overlay), *parts])
    # 叠完立刻验一次：CUDA 不可用时给明确报错，别等整首歌跑完才发现没走卡
    chk = subprocess.run([py, "-c", "import sys, torch; "
                          "sys.exit(0 if torch.cuda.is_available() else 1)"],
                         env=env, capture_output=True, text=True, timeout=120)
    if chk.returncode != 0:
        tail = (chk.stderr or chk.stdout or "").strip()[-200:]
        return None, f"ROCm torch 叠加后 CUDA 仍不可用：{tail or 'torch.cuda.is_available() 为 False'}"
    return env, ""


def kana_song_dir(song: str) -> tuple[Path | None, str]:
    """「字→かな」与「关掉注音」共用的歌名校验：必须是曲库目录名，含斜杠的一律拒，
    免得请求拼出别处的路径。"""
    name = str(song or "").strip()
    if not name or "/" in name or "\\" in name or name in (".", ".."):
        return None, "歌名不对：要传曲库里那一首的目录名"
    d = (ROOT / name).resolve()
    if d.parent != ROOT.resolve():
        return None, "歌名不对：只能处理曲库目录里的歌"
    if not d.is_dir():
        return None, f"曲库里没有这首歌：{name}"
    return d, ""


def kana_off(song: str) -> dict:
    """「关掉注音」：备份后删掉 `<歌>/kana.lab`，配词从此回到汉字成槽、不挂读音小字。

    只动 lab，不动 score.jp——谱面上已固化的假名与 `@down` 小字要用「✂ 解除」撤。
    备份与 score.jp 同一套命名（`kana.lab.bak-时间戳`），人工改过的读音随时捡得回来。
    关不掉的那一路：读音先认 `.lrc` 行内的 `漢(かな)` 括号、再认 kana.lab，所以自带括号
    注音的歌删了 lab 照样挂小字（全库 25 首有 lab，5 首属这种，4 首括号比 lab 行还多）。
    这里不去改 `/mnt/music` 下的歌词，前端三处文案已写明这个边界。"""
    d, err = kana_song_dir(song)
    if err:
        return {"ok": False, "error": err}
    lab = d / "kana.lab"
    if not lab.is_file():
        return {"ok": True, "song": d.name, "changed": False, "note": "这首歌本来就没有 kana.lab"}
    bak = bak_name(lab)
    bak.write_bytes(lab.read_bytes())
    lab.unlink()
    return {"ok": True, "song": d.name, "changed": True, "backup": bak.name, "path": str(bak)}


def kana_generate(song: str, force: bool) -> dict:
    """网页上的「汉字 → 假名」：只给这一首跑 sheet2jp/tools/lrc-kana.py，产物只有一个 `<歌>/kana.lab`。
    读音来自 UniDic（G2P，实测 86.8% 与括号注音一致），所以这个文件是**给人改的底稿**：
    已有 kana.lab 时要 force 才覆盖，人工改过的不会被按钮抹掉。
    歌名必须是曲库目录名（含斜杠的一律拒），免得请求拼出别处的路径。"""
    d, err = kana_song_dir(song)
    if err:
        return {"ok": False, "error": err}
    name = d.name
    py = tifa_python()
    if not py:
        return {"ok": False, "error": "没找到 tifa 环境的 python（fugashi + UniDic 装在这里）："
                                      "Linux 用 conda envs/tifa，Windows 先跑 setup-tifa.cmd"}
    script = SHEET2JP / "tools" / "lrc-kana.py"
    if not script.is_file():
        return {"ok": False, "error": f"找不到 {script}"}
    args = [py, str(script), "--root", str(ROOT), "--only", name, "--exact", "--write", "--json"]
    if force:
        args.append("--force")
    try:
        r = subprocess.run(args, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=900)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "生成超时（15 分钟）"}
    if r.returncode != 0:
        return {"ok": False, "error": (r.stderr or "lrc-kana.py 没有输出").strip()[-400:]}
    lines = [x for x in r.stdout.splitlines() if x.startswith("{")]
    if not lines:
        return {"ok": False, "error": "lrc-kana.py 没吐出 JSON（--json 参数丢了？）"}
    try:
        j = json.loads(lines[-1])
    except json.JSONDecodeError as e:
        return {"ok": False, "error": f"结果读不了：{e}"}
    songs = j.get("songs") or []
    if not songs:
        # 以前这里会当成"成功但 0 行"回报，前端只看到一个空读数，看不出为什么。
        # 实际原因通常是这首歌唱不到 .lrc：曲库目录里没有，audio_sources.json 指向的
        # 源音频旁边也没有同名 .lrc——没有歌词就没有汉字可翻。
        d0 = d
        has_lrc = any(p.suffix.lower() == ".lrc" for p in d0.iterdir() if p.is_file())
        return {"ok": False, "song": name, "error": (
            "找不到这首歌的 .lrc 歌词：曲库目录里没有 .lrc"
            + ("" if has_lrc else "，audio_sources.json 指向的源音频旁边也没有同名 .lrc")
            + "。汉字读音是从歌词里抽的，先补一份 .lrc 再来转换。")}
    entry = songs[0]
    if not entry.get("rows") and not entry.get("skipped"):
        return {"ok": False, "song": name, "error": (
            f"{entry.get('lrc') or '.lrc'} 里没有抽到任何汉字段（纯假名／纯中文／纯英文行都会被跳过）")}
    lab = d / "kana.lab"
    return {"ok": True, "song": name, "rows": entry.get("rows", 0),
            "existed": entry.get("existed", False), "written": entry.get("written", False),
            "skipped": entry.get("skipped", []),
            "path": str(lab) if lab.is_file() else None,
            "text": lab.read_text(encoding="utf-8", errors="replace")[:40000] if lab.is_file() else ""}


_CHORD_ROWS_LOCK = threading.Lock()
_CHORD_ROWS_CACHE: dict = {}


def chord_lab_rows(path: Path) -> list[str]:
    """`chord.lab` 里的有效和弦行：`N`（上游的 No Chord／无和弦标记）与坏行一律丢掉。

    空文件、只写着 N 的文件都返回 []——这两种都算「这首歌还没有和弦」，前端该问
    「要不要现场补跑 Tsumugi-Chords」，而不是把 N 当和弦名挂上谱面（`@chord("N")`）、
    或误以为已有和弦而把提示框吞掉。与 `chords_tsumugi.py` 的 `label != "N"` 同一口径。
    按 (path, mtime_ns, size) 缓存：曲库列表每次刷新不必把几百份 chord.lab 重新读一遍。"""
    try:
        st = path.stat()
        key = (str(path), st.st_mtime_ns, st.st_size)
    except OSError:
        return []
    with _CHORD_ROWS_LOCK:
        hit = _CHORD_ROWS_CACHE.get(key)
    if hit is not None:
        return hit
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []
    rows = []
    for line in lines:
        parts = re.split(r"\t+|\s{2,}", line.strip(), maxsplit=2)
        if len(parts) < 3:
            continue
        value = parts[2].strip()
        if value and value.upper() != "N":
            rows.append(line)
    with _CHORD_ROWS_LOCK:
        if len(_CHORD_ROWS_CACHE) >= 4096:
            _CHORD_ROWS_CACHE.clear()
        _CHORD_ROWS_CACHE[key] = rows
    return rows


def chords_of(name: str) -> dict:
    """「🎹 和弦」要的素材标记：有没有**有效**的 chord.lab、key.lab 在不在、能不能跑和弦模型。
    chord.lab 不在、是空的、或只有 N（无和弦标记）都算没有——前端会问「要不要现场补跑」；
    能不能跑也一并报上去，免得先弹一句能跑、点下去才发现解释器没装。"""
    d = ROOT / name
    return {"lab": bool(chord_lab_rows(d / "chord.lab")) if name else False,
            "key": (d / "key.lab").is_file() if name else False,
            "model": tsumugi_python() is not None}


def _has_module(py: str, module: str) -> bool:
    """解释器里有没有这个包：只查 importlib 的 find_spec，不真 import（亚秒级）。"""
    try:
        return subprocess.run(
            [py, "-c",
             "import importlib.util,sys;"
             f"sys.exit(0 if importlib.util.find_spec({module!r}) else 1)"],
            capture_output=True, timeout=60).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


_GENRES_PY: dict = {"key": None, "py": None}


def tsumugi_genres_python() -> str | None:
    """Tsumugi-Genres 的解释器：不能直接沿用和弦那个——旧机器的 GPU venv
    （~/sheetref/tsumugi-gpu）可能只装了和弦包。按同一顺序找，挑第一个真装了
    tsumugi_genres 的；TSUMUGI_GENRES_PY 显式给了就只认它。"""
    env = os.environ.get("TSUMUGI_GENRES_PY")
    if env:
        return env if Path(env).is_file() else None
    exe = "Scripts/python.exe" if IS_WIN else "bin/python"
    cands = [Path(p) for p in (os.environ.get("TSUMUGI_PY"),) if p]
    cands += [REFINED_ROOT / "tsumugi-venv" / exe,
              Path.home() / "sheetref" / "tsumugi-gpu" / exe,
              REFINED_PY,
              Path.home() / "miniconda3" / "envs" / "tsumugi" / exe,
              Path.home() / "anaconda3" / "envs" / "tsumugi" / exe]
    key = tuple(str(c) for c in cands)
    if _GENRES_PY["key"] == key and _GENRES_PY["py"] is not None:
        return _GENRES_PY["py"]
    for c in cands:
        if c.is_file() and _has_module(str(c), "tsumugi_genres"):
            _GENRES_PY.update(key=key, py=str(c))
            return str(c)
    return None


_GENRES_CACHE_LOCK = threading.Lock()
_GENRES_CACHE: dict = {}


def genres_of(name: str, top: int = 12) -> list[dict]:
    """读 `<歌>/genres.json` 的题材标签（Tsumugi-Genres，137 路分数）。

    只给前端前 `top` 路（卡片只挂前两三个，曲谱页展开看前十二），按分数降序；
    文件缺失/损坏/旧版没有 genres 数组都按「还没识别」处理，不影响曲库列表。
    按 (path, mtime_ns, size) 缓存解析结果。"""
    if not name:
        return []
    p = ROOT / name / "genres.json"
    try:
        st = p.stat()
        key = (str(p), st.st_mtime_ns, st.st_size)
    except OSError:
        return []
    with _GENRES_CACHE_LOCK:
        hit = _GENRES_CACHE.get(key)
    if hit is None:
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        out = []
        for g in data.get("genres") or []:
            try:
                label = str(g.get("name") or "").strip()
                score = float(g.get("score") or 0.0)
            except (AttributeError, TypeError, ValueError):
                continue
            if label:
                out.append({"name": label, "score": round(score, 4)})
        out.sort(key=lambda g: g["score"], reverse=True)
        hit = out
        with _GENRES_CACHE_LOCK:
            if len(_GENRES_CACHE) >= 4096:
                _GENRES_CACHE.clear()
            _GENRES_CACHE[key] = hit
    return hit[:top]


def genres_generate(song: str) -> dict:
    """网页上的「识别题材」：给这一首跑 Tsumugi-Genres，只写 `<歌>/genres.json`。

    只要源音频（不依赖 beat.lab）；写临时文件，成功才备份旧件并原子换入。
    解释器优先用和弦那份，但必须真装了 tsumugi_genres；没装/没源音频时回清楚的原因。
    """
    d, err = kana_song_dir(song)
    if err:
        return {"ok": False, "error": err}
    name = d.name
    sources = load_audio_sources()
    src = audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name)
    if not src or not Path(src).is_file():
        return {"ok": False, "error": "找不到源音频：先用「🎵 原曲」标一下这首歌的音频文件"}
    py = tsumugi_genres_python()
    if not py:
        return {"ok": False, "error": "没找到装了 Tsumugi-Genres 的解释器（TSUMUGI_GENRES_PY / "
                                      "安装根的 tsumugi-venv / ~/sheetref/tsumugi-gpu / Refined venv / "
                                      "conda tsumugi），先跑 install.sh / install.cmd 装包"}
    if not GENRES_SCRIPT.is_file():
        return {"ok": False, "error": f"找不到 {GENRES_SCRIPT}"}
    if not _TSUMUGI_LOCK.acquire(blocking=False):
        return {"ok": False, "error": "已经在跑 Tsumugi 模型（和弦／题材）了：等这一首跑完再点"}
    # 临时名也以 .json 结尾：genres_tsumugi.py 只认后缀判断「这是文件还是目录」
    tmp = d / f".genres.json.tmp-{os.getpid()}.json"
    logs: list[str] = []
    try:
        for dev, timeout in (("auto", 1200), ("cpu", 2400)):
            args = [py, str(GENRES_SCRIPT), str(src), "--out", str(tmp),
                    "--device", dev, "--model", GENRES_MODEL, "--top", "5"]
            try:
                r = subprocess.run(args, capture_output=True, text=True,
                                   encoding="utf-8", errors="replace", timeout=timeout)
            except subprocess.TimeoutExpired:
                logs.append(f"{dev}：超时（{timeout // 60} 分钟）")
                continue
            tail = (r.stderr or r.stdout or "").strip()[-300:]
            if r.returncode == 0 and tmp.is_file():
                try:
                    data = json.loads(tmp.read_text(encoding="utf-8"))
                    rows = data.get("genres") or []
                except (OSError, ValueError):
                    rows = []
                if not rows:
                    return {"ok": False, "song": name, "written": False,
                            "error": "题材模型没给出可用结果：没写 genres.json", "log": tail}
                dest = d / "genres.json"
                bak = None
                if dest.is_file():
                    bak = bak_name(dest)
                    shutil.copyfile(str(dest), str(bak))
                os.replace(tmp, dest)
                top = [f"{g.get('name')} {float(g.get('score') or 0):.2f}"
                       for g in rows[:5] if isinstance(g, dict)]
                return {"ok": True, "song": name, "written": True, "device": dev,
                        "rows": len(rows), "top": top,
                        "backup": bak.name if bak else None, "log": tail}
            logs.append(f"{dev}：{tail}")
        return {"ok": False, "error": "题材模型没跑成：" + "；".join(x for x in logs if x)[-500:]}
    finally:
        try:
            tmp.unlink()
        except OSError:
            pass
        _TSUMUGI_LOCK.release()


def _refined_env():
    """Refined 解释器 + 代码 + 权重（重切用）。缺任何一样回 None。"""
    exe = "python.exe" if IS_WIN else "python"
    py = os.environ.get("REFINED_PY")
    py = py or _first_file(REFINED_PY, REFINED_ROOT / "venv" / ("Scripts" if IS_WIN else "bin") / exe,
                           Path.home() / "sheetref" / "tsumugi-gpu" / ("Scripts" if IS_WIN else "bin") / exe,
                           Path.home() / "miniconda3" / "envs" / "sheetsage2-gpu" / "bin" / exe)
    pkg = Path(os.environ.get("REFINED_PKG") or REFINED_ROOT / "SheetSage2-Refined")
    if not (pkg / "sheetsage2_refined" / "__main__.py").is_file():
        pkg = Path.home() / "sheetref" / "ss2ref"
    model = Path(os.environ.get("REFINED_MODEL") or REFINED_ROOT / "model")
    if not (model / "config.json").is_file():
        for cand in (Path.home() / "sheetref" / "model2", Path.home() / "sheetref" / "model"):
            if (cand / "config.json").is_file():
                model = cand
                break
    return py, pkg, model


def _recut_next_version(d: Path) -> int:
    """下一个重切版本号。版本目录 `重切N/` 与两个谱组 `固定调简谱·重切N` 都算数；
    版本只增不改，所以取已有最大值 + 1。"""
    seen = 0
    for sub in d.iterdir():
        if not sub.is_dir():
            continue
        m = re.fullmatch(r"重切(\d+)", sub.name)
        if m:
            seen = max(seen, int(m.group(1)))
            continue
        for base in _RECUT_GROUP_BASES:
            m = re.fullmatch(re.escape(base) + r"·重切(\d+)", sub.name)
            if m:
                seen = max(seen, int(m.group(1)))
    return seen + 1


def _recut_snapshot(song: Path, dest: Path) -> list[str]:
    """把重排要用的输入拷进版本目录（只读源目录，不碰谱组、`*.orig` 与用户文件）。"""
    copied: list[str] = []
    for pat in _RECUT_SNAPSHOT_GLOBS:
        for f in song.glob(pat):
            if f.is_file():
                shutil.copyfile(str(f), str(dest / f.name))
                copied.append(f.name)
    return sorted(copied)


def _recut_cuda_ok(py: str) -> bool:
    """这个解释器有没有能用的 GPU（CUDA/ROCm）。按解释器缓存，别拿 CPU venv 的答案套 GPU venv。"""
    if py not in _RECUT_CUDA:
        try:
            r = subprocess.run([py, "-c", "import torch;print(1 if torch.cuda.is_available() else 0)"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace",
                               timeout=90)
            _RECUT_CUDA[py] = r.returncode == 0 and r.stdout.strip().endswith("1")
        except Exception:
            _RECUT_CUDA[py] = False
    return _RECUT_CUDA[py]


def aux_gpu_py() -> Path | None:
    """辅助模型（sections/keys/beats）可选的 GPU 解释器：`REFINED_GPU_PY`，否则依次找
    `REFINED_ROOT/venv-rocm10`（ROCm 10.x，实测快得多）、`REFINED_ROOT/venv-rocm`（ROCm 7.x）。
    有文件不代表认卡，还要 `_recut_cuda_ok`。"""
    env = (os.environ.get("REFINED_GPU_PY") or "").strip()
    exe = "python.exe" if IS_WIN else "python"
    if env:
        cand = Path(env)
        return cand if cand.is_file() else None
    for name in ("venv-rocm10", "venv-rocm"):
        cand = REFINED_ROOT / name / ("Scripts" if IS_WIN else "bin") / exe
        if cand.is_file():
            return cand
    return None


def transcribe_gpu_py() -> Path | None:
    """设置页「转写 GPU」显示与 probe-refined 诊断用的 GPU 解释器。

    与 aux_gpu_py 分开：aux_gpu_py 还经 _recut_devices 决定重切/aux 的实际设备，
    这里只对齐设置/诊断口径，不改变入队、重切与 aux 的行为。候选顺序与
    aux_gpu_py 一致（显式 REFINED_GPU_PY > Windows/AI 盘 venv-rocm10/venv-rocm），
    另补 Linux conda 的 sheetsage2-gpu——_refined_env/_tifa_rocm_site 都认这个
    ROCm env，但按 Windows venv 布局找目录的 aux_gpu_py 不会扫 ~/miniconda3/envs。
    有文件不代表认卡，probe-refined 会真跑 torch.cuda 检测。"""
    env = (os.environ.get("REFINED_GPU_PY") or "").strip()
    exe = "python.exe" if IS_WIN else "python"
    if env:
        cand = Path(env)
        return cand if cand.is_file() else None
    for name in ("venv-rocm10", "venv-rocm"):
        cand = REFINED_ROOT / name / ("Scripts" if IS_WIN else "bin") / exe
        if cand.is_file():
            return cand
    linux_conda_gpu = Path.home() / "miniconda3" / "envs" / "sheetsage2-gpu" / "bin" / exe
    if linux_conda_gpu.is_file():
        return linux_conda_gpu
    return None


def _recut_devices(py: str) -> tuple[str, str]:
    """这次用哪个解释器、哪个设备：显式 RECUT_DEVICE / REFINED_DEVICE 优先；有 GPU venv 就用它，
    否则 CPU venv。返回 (解释器, 设备)；GPU 的失败回退由 audio/aux_head.py 自己做。"""
    pref = (os.environ.get("RECUT_DEVICE") or os.environ.get("REFINED_DEVICE") or "").strip()
    if pref == "cpu":
        return py, "cpu"
    gpu = aux_gpu_py()
    if gpu and _recut_cuda_ok(str(gpu)):
        return str(gpu), (pref if pref.startswith("cuda") else "cuda")
    return py, "cpu"


def _recut_fingerprint(src: Path, model: Path) -> str:
    """网格指纹：源音频 + 模型 config + beat-v7u 权重的体积/mtime。相同就不用重跑模型。"""
    import hashlib
    parts: list[str] = []
    for f in (Path(src), model / "config.json", model / "heads" / "beat-v7u.safetensors"):
        try:
            st = f.stat()
            parts += [str(f), str(st.st_size), str(st.st_mtime_ns)]
        except OSError:
            parts += [str(f)]
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:16]


def _recut_reuse_grid(song: Path, dest: Path, fingerprint: str) -> str | None:
    """找最近一个指纹相同的版本目录，直接把它的 beat/downbeat/meter.lab 当这次网格。
    `JIANPU_RECUT_REUSE=0` 可关掉，强制重跑模型。"""
    if os.environ.get("JIANPU_RECUT_REUSE") == "0":
        return None
    versions = [s for s in song.iterdir() if s.is_dir() and re.fullmatch(r"重切(\d+)", s.name)]
    versions.sort(key=lambda s: int(re.fullmatch(r"重切(\d+)", s.name).group(1)), reverse=True)
    for sub in versions:
        mf = sub / "manifest.json"
        if not mf.is_file():
            continue
        try:
            meta = json.loads(mf.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(meta, dict) or meta.get("fingerprint") != fingerprint:
            continue
        if not all((sub / fn).is_file() for fn in _RECUT_METER_FILES):
            continue
        for fn in _RECUT_METER_FILES:
            shutil.copyfile(str(sub / fn), str(dest / fn))
        return sub.name
    return None


def recut_meter_generate(song: str) -> dict:
    """网页「重切节奏」：用 SheetSage2-Refined 的 beat-v7u 重切这一首的拍网格 + 逐小节拍号，
    生成**独立的新谱组** `固定调简谱·重切N` / `首调简谱·重切N`。

    原始 `固定调简谱/`、`首调简谱/`、歌曲根上的 beat/downbeat/meter.lab、`*.orig` 与用户
    文件一概不动。每次重切新增一个版本目录 `重切N/`（内含这一版自己的 beat/downbeat/meter.lab
    与输入快照），旧版本不覆盖、不清理；失败只清本次临时产物。

    1) `python -m sheetsage2_refined.beats`（真 numba）→ 临时 `*.beats.json`
    2) `audio/refined_meter.py --json … --refresh-grid` → 临时 `grid/`（保留真实变拍）
    3) 以版本目录为输入重排 sheet2jp `-f jp,svg,je` → 临时输出（只出固定调/首调基础简谱）
    4) 成功后一次性搬入：`重切N/` + 两个 `·重切N` 谱组
    """
    d, err = kana_song_dir(song)
    if err:
        return {"ok": False, "error": err}
    name = d.name
    sources = load_audio_sources()
    src = audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name)
    if not src or not Path(src).is_file():
        return {"ok": False, "error": "找不到源音频：先用「🎵 原曲」标一下这首歌的音频文件"}
    if not (d / "beat.lab").is_file():
        return {"ok": False, "error": "这首歌没有拍网格 beat.lab：先完成转写"}
    if not RECUT_METER_SCRIPT.is_file():
        return {"ok": False, "error": f"找不到 {RECUT_METER_SCRIPT}"}
    env = _refined_env()
    if env is None:
        return {"ok": False, "error": "没找到 Refined 解释器"}
    py, pkg, model = env
    if not py or not Path(str(py)).is_file():
        return {"ok": False, "error": "没找到装了 SheetSage2-Refined 的解释器（REFINED_PY / Refined venv / ~/sheetref）"}
    if not (pkg / "sheetsage2_refined" / "__main__.py").is_file():
        return {"ok": False, "error": f"没找到 Refined 代码：{pkg}（REFINED_PKG）"}
    if not (model / "config.json").is_file():
        return {"ok": False, "error": f"没找到 Refined 权重：{model}（REFINED_MODEL）"}
    if not (model / "heads" / "beat-v7u.safetensors").is_file():
        return {"ok": False, "error": f"权重缺少 beat-v7u.safetensors：{model/'heads'}（重切需要 beat-v7u bar head）"}
    if not _has_module(str(py), "sheetsage2_refined"):
        # PYTHONPATH 可能救；但先给清楚原因。仍尝试子进程（设 PYTHONPATH）。
        pass
    if not _RECUT_LOCK.acquire(blocking=False):
        return {"ok": False, "error": "已经在跑重切/模型了：等这一首跑完再点"}

    logs: list[str] = []
    steps: dict[str, float] = {}
    device = ""
    work = Path(tempfile.mkdtemp(prefix="recut-"))
    verdir = work / "version"          # 版本目录草稿：成功后改名成 重切N
    griddir = work / "grid"            # 这一版自己的拍网格草稿
    outdir = work / "out"              # 简谱草稿
    beatsdir = work / "beats"
    env2 = dict(os.environ)
    env2["PYTHONPATH"] = str(pkg) + os.pathsep + env2.get("PYTHONPATH", "")
    t0 = time.perf_counter()
    try:
        griddir.mkdir()
        # --- 1/2) 网格：源音频与模型没变就复用上一版的网格，否则 beat-v7u → refresh-grid ---
        fp = _recut_fingerprint(src, model)
        reused = _recut_reuse_grid(d, griddir, fp)
        if reused:
            device = "reuse"
            steps["grid"] = 0.0
            logs.append(f"复用 {reused} 的网格（源音频与模型未变）")
        else:
            beatsdir.mkdir()
            threads = max(1, int(os.environ.get("RECUT_THREADS") or _RECUT_THREADS))
            bpy, dev = _recut_devices(str(py))
            frac = os.environ.get("RECUT_GPU_MEMORY_FRACTION") or "0.9"
            t = time.perf_counter()
            # 走 audio/aux_head.py：GPU 这趟禁用 MIOpen（Windows 无 MSVC 时 GRU/卷积会崩），
            # 显存不够自己退回 CPU venv 再跑，产物位置不变
            args = [bpy, str(HERE.parent / "audio" / "aux_head.py"), "beats", str(src),
                    "--model", str(model), "--out-dir", str(beatsdir), "--device", dev,
                    "--threads", str(threads), "--memory-fraction", str(frac),
                    "--cpu-python", str(py)]
            try:
                r = subprocess.run(args, capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=2400, env=env2)
            except subprocess.TimeoutExpired:
                return _recut_err(f"beat-v7u 超时（{dev}）", logs)
            steps[f"beats_{dev}"] = round(time.perf_counter() - t, 1)
            logs.append(f"{dev} {steps[f'beats_{dev}']}s " + (r.stderr or r.stdout or "").strip()[-200:])
            beats_json = next(iter(beatsdir.glob("*.beats.json")), None)
            if r.returncode != 0 or beats_json is None or not beats_json.is_file():
                return _recut_err("beat-v7u 没跑成", logs)
            device = dev
            # --- 2) refined_meter.py --json --refresh-grid（只写临时 grid，不动歌曲根）---
            t = time.perf_counter()
            try:
                r = subprocess.run([str(py), str(RECUT_METER_SCRIPT), "--json", str(beats_json),
                                    "--out", str(griddir), "--refresh-grid"],
                                   capture_output=True, text=True, encoding="utf-8", errors="replace",
                                   timeout=300)
                logs.append((r.stderr or r.stdout or "").strip()[-200:])
            except subprocess.TimeoutExpired:
                return _recut_err("refined_meter 超时", logs)
            steps["meter"] = round(time.perf_counter() - t, 1)
            if r.returncode != 0:
                return _recut_err("refresh-grid 失败", logs)
            for fn in _RECUT_METER_FILES:
                if not (griddir / fn).is_file():
                    return _recut_err(f"refresh-grid 没产出 {fn}", logs)
        # --- 3) 版本目录：输入快照 + 这一版自己的网格 ---
        verdir.mkdir()
        snap = _recut_snapshot(d, verdir)
        for fn in _RECUT_METER_FILES:
            shutil.copyfile(str(griddir / fn), str(verdir / fn))
        # --- 4) 重排：只出固定调/首调基础简谱，派生谱组（五线谱/转调/单旋律/双声部）不碰 ---
        cmd = [node_bin(), str(SHEET2JP / "dist" / "cli.mjs"), str(verdir), "-o", str(outdir),
               "--octave-shift", song_octave(d), "-f", "jp,svg,je"]
        if (verdir / "chord.lab").is_file():
            cmd += ["--chords"]
        t = time.perf_counter()
        try:
            r = subprocess.run(cmd, cwd=SHEET2JP, capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=900)
            logs.append((r.stderr or r.stdout or "").strip()[-300:])
        except subprocess.TimeoutExpired:
            return _recut_err("重排超时", logs)
        steps["render"] = round(time.perf_counter() - t, 1)
        if r.returncode != 0:
            return _recut_err("重排没跑成", logs)
        fixed = outdir / "固定调简谱"
        movable = outdir / "首调简谱"
        if not (fixed / "score.jp").is_file():
            return _recut_err("重排没产出 固定调简谱/score.jp", logs)
        if not (movable / "score.jp").is_file():
            return _recut_err("重排没产出 首调简谱/score.jp", logs)
        # --- 5) 版本号与元数据（到这里才确定目录名；之前一个字节都没落进曲库）---
        n = _recut_next_version(d)
        vname = f"{RECUT_VERSION_PREFIX}{n}"
        gnames = [f"{_RECUT_GROUP_BASES[0]}·{vname}", f"{_RECUT_GROUP_BASES[1]}·{vname}"]
        if (d / vname).exists() or any((d / g).exists() for g in gnames):
            return _recut_err(f"版本目录已存在：{vname}", logs)
        try:
            bars = sum(1 for line in (verdir / "meter.lab").read_text(encoding="utf-8").splitlines()
                       if line.strip())
        except OSError:
            bars = 0
        created = time.strftime("%Y-%m-%d %H:%M:%S")
        meta = {
            "kind": "recut-version",
            "version": n,
            "versionDir": vname,
            "song": name,
            "created": created,
            "audio": str(src),
            "device": device,
            "grid": list(_RECUT_METER_FILES),
            "bars": bars,
            "groups": gnames,
            "snapshot": snap,
            "fingerprint": fp,
            "reusedFrom": reused,
            "timings": dict(steps),
            "source": "SheetSage2-Refined beat-v7u HeadBeats + audio/refined_meter.py --json --refresh-grid",
            "note": "本版本只由 重切N/ 下的网格生成；歌曲根的 beat/downbeat/meter.lab 属原转写，未改动",
        }
        (verdir / "manifest.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        for sub in (fixed, movable):
            (sub / "recut.json").write_text(json.dumps({
                "version": n,
                "versionDir": vname,
                "grid": list(_RECUT_METER_FILES),
                "source": meta["source"],
                "created": created,
            }, ensure_ascii=False, indent=2), encoding="utf-8")
        # --- 6) 一次性搬入：版本目录 + 两个新谱组（目标名已确认不存在）---
        shutil.move(str(verdir), str(d / vname))
        for sub, gname in ((fixed, gnames[0]), (movable, gnames[1])):
            shutil.move(str(sub), str(d / gname))
        steps["total"] = round(time.perf_counter() - t0, 1)
        return {"ok": True, "song": name, "recut": True, "version": n, "versionDir": vname,
                "groups": gnames, "bars": bars, "device": device, "reused": reused,
                "elapsed": steps["total"], "steps": dict(steps),
                "log": "；".join(x for x in logs if x)[-500:]}
    finally:
        shutil.rmtree(work, ignore_errors=True)
        _RECUT_LOCK.release()


def _recut_err(msg: str, logs: list[str]) -> dict:
    """重切失败：已有谱组、根网格、`*.orig` 一个都不动；临时目录由 finally 清掉。"""
    return {"ok": False, "error": msg + "（本次临时产物已清理，已有谱组和网格未改动）",
            "log": "；".join(x for x in logs if x)[-500:]}


def chords_generate(song: str) -> dict:
    """网页上的「现场补跑和弦」：给这一首重跑 Tsumugi-Chords，只写 `<歌>/chord.lab`。

    读的是转写时落盘的 beat/downbeat/key.lab 与当前源音频——和弦边界与谱面小节网格同源，
    不用整首重转写。先写临时文件，成功才备份旧 chord.lab 并原子换入；设备 auto 失败再退
    cpu 试一次（与启动器同一套，显卡不可用时 auto 自己也会退）。整首都判 N（无和弦）时
    不写文件——那样只会留个空壳让 🎹 开关反复空转。"""
    d, err = kana_song_dir(song)
    if err:
        return {"ok": False, "error": err}
    name = d.name
    if not (d / "beat.lab").is_file():
        return {"ok": False, "error": "这首歌没有 beat.lab：和弦模型要拍网格，得先转写一次"}
    sources = load_audio_sources()
    src = audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name)
    if not src or not Path(src).is_file():
        return {"ok": False, "error": "找不到源音频：先用「🎵 原曲」标一下这首歌的音频文件"}
    py = tsumugi_python()
    if not py:
        return {"ok": False, "error": "没找到 Tsumugi-Chords 的解释器（TSUMUGI_PY / 安装根的 tsumugi-venv / "
                                      "~/sheetref/tsumugi-gpu / Refined venv / conda tsumugi），装好再试"}
    if not CHORDS_SCRIPT.is_file():
        return {"ok": False, "error": f"找不到 {CHORDS_SCRIPT}"}
    if not _TSUMUGI_LOCK.acquire(blocking=False):
        return {"ok": False, "error": "已经在跑 Tsumugi 模型（和弦／题材）了：等这一首跑完再点"}
    tmp = d / f".chord.lab.tmp-{os.getpid()}"
    logs: list[str] = []
    try:
        for dev, timeout in (("auto", 900), ("cpu", 1800)):
            args = [py, str(CHORDS_SCRIPT), str(d), str(src), "--notation", "symbol",
                    "--device", dev, "--model", CHORDS_MODEL, "--out", str(tmp)]
            try:
                r = subprocess.run(args, capture_output=True, text=True,
                                   encoding="utf-8", errors="replace", timeout=timeout)
            except subprocess.TimeoutExpired:
                logs.append(f"{dev}：超时（{timeout // 60} 分钟）")
                continue
            tail = (r.stderr or r.stdout or "").strip()[-300:]
            if r.returncode == 0 and tmp.is_file():
                valid_rows = chord_lab_rows(tmp)
                if not valid_rows:
                    # 整首都判成 N：写出空 chord.lab 只会让开关空转、下次又来问补跑。
                    # 干脆不落盘（旧件也不动），把这个结果说清楚，别留一个空壳文件。
                    return {"ok": False, "song": name, "written": False,
                            "error": "和弦模型判这首整首都没有和弦（No Chord）：没写 chord.lab，"
                                     "免得留个空文件让开关反复空转；换个音源或换首歌再试",
                            "log": tail}
                lab = d / "chord.lab"
                bak = None
                if lab.is_file():
                    bak = bak_name(lab)
                    shutil.copyfile(str(lab), str(bak))
                os.replace(tmp, lab)
                return {"ok": True, "song": name, "written": True, "device": dev,
                        "rows": len(valid_rows),
                        "backup": bak.name if bak else None, "log": tail}
            logs.append(f"{dev}：{tail}")
        return {"ok": False, "error": "和弦模型没跑成：" + "；".join(x for x in logs if x)[-500:]}
    finally:
        try:
            tmp.unlink()
        except OSError:
            pass
        _TSUMUGI_LOCK.release()


def audio_due(lrc: str | None, updated: float, au: dict | None, src_ok: bool,
              group: Path | None = None) -> bool:
    """这首的裁判数字还能不能信：没跑过 / .lrc 或谱面改过 / 跳过状态改过 / 上次是临时失败
    → 要重算。静态失败（没词、没源音频、可用行不足）重跑也没用，不催用户。"""
    if not lrc or not src_ok:
        return False
    if not au:
        return True
    if au.get("ok"):
        try:
            lrc_mtime = Path(lrc).stat().st_mtime
        except OSError:
            lrc_mtime = 0.0
        if max(updated, lrc_mtime) > au.get("at", 0):
            return True
        return audio_skip_stale(group.parent.name, au) if group else False
    return not str(au.get("reason") or "").startswith(_A_SCAN_STATIC_FAIL)


def tifa_ready(name: str, sources: dict) -> tuple:
    lrc = find_lrc(name, sources)
    src = audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name)
    return lrc, bool(src) and Path(src).is_file()


def audio_scan_targets(force: bool = False, song: str = "") -> list[str]:
    """默认只挑要重算的；force 时把所有有词、有源音频、有固定调谱的歌都排进去。
    `song` 非空＝工作页的「只跑这一首」：跳过新旧判断，但门槛照旧（没词、没源音频、
    没固定调谱跑了也是白跑，对齐脚本第一句就去找那个 score.jp）。
    只用目录 stat，不走 song_summary（那边要 ffprobe 读标签，95 首能把请求挂住几十秒）。"""
    sources = load_audio_sources()
    if song:
        d = ROOT / song
        if not (d / "固定调简谱" / "score.jp").is_file():
            return []
        lrc, src_ok = tifa_ready(song, sources)
        return [song] if lrc and src_ok else []
    out = []
    for d in sorted(ROOT.iterdir()):
        if not d.is_dir() or d.name.startswith("."):
            continue
        if not (d / "固定调简谱" / "score.jp").is_file():
            continue
        lrc, src_ok = tifa_ready(d.name, sources)
        if not lrc or not src_ok:
            continue
        if force:
            out.append(d.name)
            continue
        try:
            updated = max((p.stat().st_mtime for p in d.glob("*/score.jp")), default=0.0)
        except OSError:
            updated = 0.0
        if audio_due(lrc, updated, a_stats(d.name), src_ok, d / "固定调简谱"):
            out.append(d.name)
    return out


def audio_scan_status() -> dict:
    with _A_SCAN_LOCK:
        return {"running": _a_scan["running"], "error": _a_scan["error"],
                "done": _a_scan["done"], "total": _a_scan["total"],
                "current": _a_scan["current"], "empty": _a_scan["empty"],
                "song": _a_scan["song"]}


def write_tifa_prepared(name: str) -> Path:
    """给对齐器备料：与词行面板同一套解析（lyric-rows.mjs，键也是它算的），
    人工「跳过」的行剔掉——那些行不唱，喂给对齐器只会逼它把字硬塞进器乐里。
    状态取「固定调简谱」那组（扫描门槛绑在这组）。落临时文件，调用方跑完就删。"""
    lrc = find_lrc(name)
    if not lrc:
        raise RuntimeError(f"{name}：找不到 .lrc，备不了料")
    args = [node_bin(), str(HERE / "lyric-rows.mjs"), lrc]
    kana = ROOT / name / "kana.lab"
    if kana.is_file():
        args.append(str(kana))
    r = subprocess.run(args, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=60)
    out = (r.stdout or "").strip()
    try:
        data = json.loads(out) if out else {}
    except Exception:
        data = {}
    if not isinstance(data.get("rows"), list):
        raise RuntimeError(f"{name}：词行备料失败：{str(data.get('error') or r.stderr or out)[:200]}")
    modes = load_lyric_modes(ROOT / name / "固定调简谱")
    rows = data["rows"]
    # 键集按状态表原样记（不挑「对得上行的」）：audio_skip_stale 也是原样读表比，
    # 两边同口径。表里可能有孤儿键（行后来被 parseLrc 的名单过滤剔掉了），照样记。
    skipped = sorted(k for k, v in modes.items()
                     if isinstance(v, dict) and v.get("mode") == "skip")
    drop = set(skipped)
    lines = [{"t": x["t"], "text": x["text"]} for x in rows if x["key"] not in drop]
    fd, tmp = tempfile.mkstemp(prefix="tifa-prepared-", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"lines": lines, "skipped": skipped}, f, ensure_ascii=False)
    return Path(tmp)


def _audio_scan_worker(force: bool, song: str = "") -> None:
    try:
        py = tifa_python()
        if not py:
            raise RuntimeError(f"没找到 tifa 环境：{TIFA_SETUP_HINT}，或设 TIFA_PY 指向该环境的 python")
        if not TIFA_TOOL.is_file():
            raise RuntimeError(f"缺对齐脚本 {TIFA_TOOL}（更新代码：tools\\update.cmd）")
        if not (TIFA_REPO / "infer.py").is_file():
            raise RuntimeError(f"缺 TIFA 仓库 {TIFA_REPO}：{TIFA_SETUP_HINT}")
        if not TIFA_MODEL.is_file():
            raise RuntimeError(f"缺 TIFA 模型 {TIFA_MODEL}：{TIFA_SETUP_HINT}")
        if not shutil.which("ffmpeg"):
            raise RuntimeError("缺 ffmpeg（对齐器要按块切音频）：winget install Gyan.FFmpeg")
        # TIFA_ROCM=1 才建叠加层并校验 CUDA；关着时 scan_env 是 None（＝照旧继承环境）
        scan_env, err = tifa_rocm_env(py)
        if err:
            raise RuntimeError(err)
        # 挑歌要遍历曲库（/mnt 是 FUSE，冷读一首一首 stat 可能几十秒），放在线程里做，
        # 请求线程立刻回包，页面先显示「准备中」。
        targets = audio_scan_targets(force, song)
        with _A_SCAN_LOCK:
            _a_scan["total"] = len(targets)
            if not targets:
                if song:
                    # 单曲跑不成不是「没活干」，得把缺的东西说出来：没词、没源音频、没固定调谱
                    _a_scan["error"] = (f"「{song}」跑不了音频裁判：要有 .lrc、在 audio_sources.json "
                                        "里记好还存在的源音频，而且有「固定调简谱」")
                _a_scan["empty"] = True
                return
        for i, name in enumerate(targets, start=1):
            _a_scan["current"] = name
            # 一首一个进程：单曲失败不拖累整批；进度也按首走
            # --exact 是给「只跑这一首」兜底的：--only 原本按子串挑，短歌名会把别的歌一起捞进来
            # --prepared：按词行面板的解析与「跳过」状态备料，对齐器只量真正要唱的行
            prep = write_tifa_prepared(name)
            try:
                cmd = [py, str(TIFA_TOOL), "--root", str(ROOT), "--tifa", str(TIFA_REPO),
                       "--model", str(TIFA_MODEL), "--exact", "--only", name,
                       "--prepared", str(prep)]
                r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=2400, cwd=str(SHEET2JP),
                                   env=scan_env)
            finally:
                prep.unlink(missing_ok=True)
            if r.returncode != 0:
                tail = (r.stderr or r.stdout or "").strip()[-400:]
                raise RuntimeError(f"{name}：{tail or f'退出码 {r.returncode}'}")
            _a_scan["done"] = i
            _a_stats_cache.update(mtime=None, data={})  # 下一首/页面立刻读到新数字
    except Exception as e:
        _a_scan["error"] = f"{type(e).__name__}: {e}"[:500]
    finally:
        _a_scan["running"] = False
        _a_scan["current"] = ""


def start_audio_scan(force: bool = False, song: str = "") -> dict:
    # 先短拿 _Q_LOCK 看转写队列，再拿 _A_SCAN_LOCK——顺序必须与 /api/restart 一致，避免互锁
    with _Q_LOCK:
        busy = any(j["status"] in ("running", "queued") for j in JOBS)
    if busy:
        return {"ok": False, "error": "还有转写任务在跑，等它结束再算音频裁判"}
    name = ""
    if song:
        d, err = kana_song_dir(song)
        if err:
            return {"ok": False, "error": err}
        name = d.name
    with _A_SCAN_LOCK:
        if _a_scan["running"]:
            return {"ok": True, **_a_scan_status()}
        _a_scan.update(running=True, error=None, done=0, total=0, current="",
                       started=time.time(), force=force, empty=False, song=name)
    threading.Thread(target=_audio_scan_worker, args=(force, name), daemon=True).start()
    return {"ok": True, "running": True, "total": 0, "force": force, "song": name}


def lyric_scan_jobs() -> list[dict]:
    """待体检的歌：既找得到 .lrc、又有 score.jp 脚本（没脚本无从配词）。
    谱面取固定调简谱，没有就取第一个有脚本的组——歌词行是同一条注入链，用哪组都不改变配得上/配不上。"""
    jobs = []
    for d in sorted(ROOT.iterdir()):
        if not d.is_dir() or d.name.startswith("."):
            continue
        lrc = find_lrc(d.name)
        if not lrc:
            continue
        jp = None
        for sub in sorted(d.iterdir()):
            if not sub.is_dir() or sub.name.startswith(SKIP_PREFIX):
                continue
            cand = sub / "score.jp"
            if cand.is_file():
                jp = cand
                if sub.name == "固定调简谱":
                    break
        if jp is None:
            continue
        db = d / "downbeat.lab"
        kana = d / "kana.lab"
        jobs.append({"name": d.name, "score": str(jp), "lrc": lrc,
                     "kana": str(kana) if kana.is_file() else None,
                     "downbeat": str(db) if db.is_file() else None})
    return jobs


def scan_lyrics() -> dict:
    """全量跑一次配词体检，跑完原子替换缓存文件；同一时刻只允许一个在跑。"""
    with _L_SCAN_LOCK:
        if _l_scan["running"]:
            return {"running": True}
        _l_scan.update(running=True, error=None)
    try:
        jobs = lyric_scan_jobs()
        LYRIC_MANIFEST.write_text(json.dumps(jobs, ensure_ascii=False), encoding="utf-8")
        new = Path(str(LYRIC_STATS) + ".new")
        # cwd 用 sheet2jp 与 /api/compile 一致；脚本本身按自己的位置找 bundle，与 cwd 无关
        r = subprocess.run([node_bin(), str(HERE / "lyric-scan.mjs"), str(LYRIC_MANIFEST), str(new)],
                           capture_output=True, text=True, timeout=900, cwd=SHEET2JP)
        if r.returncode != 0 or not new.is_file():
            raise RuntimeError((r.stderr or r.stdout or "node 无输出").strip()[:400])
        data = json.loads(new.read_text(encoding="utf-8"))
        new.replace(LYRIC_STATS)
        _l_stats_cache.update(mtime=None, data={})  # 强制下次重读
        ok = sum(1 for v in data["songs"].values() if v.get("ok"))
        return {"ok": True, "jobs": len(jobs), "scanned": len(data["songs"]), "attachOk": ok}
    except Exception as e:
        _l_scan["error"] = f"{type(e).__name__}: {e}"[:400]
        return {"ok": False, "error": _l_scan["error"]}
    finally:
        _l_scan["running"] = False


_LRC_JA_LOCK = threading.Lock()
_LRC_JA_CACHE: dict = {}


def lrc_is_japanese(path: str) -> bool:
    """歌词里有没有假名——只用来决定「字→かな」这个按钮要不要出现。
    .lrc 编码五花八门，按 UTF-8 → Shift-JIS → GB18030 依次试，任一解出假名就算日文。
    按 (path, mtime_ns, size) 缓存：曲库列表每次刷新不用把 300 多份歌词重新读一遍。"""
    try:
        st = Path(path).stat()
        key = (path, st.st_mtime_ns, st.st_size)
    except OSError:
        return False
    with _LRC_JA_LOCK:
        hit = _LRC_JA_CACHE.get(key)
    if hit is not None:
        return hit
    try:
        raw = Path(path).read_bytes()[:20000]
    except OSError:
        return False
    result = False
    for enc in ("utf-8-sig", "shift_jis", "gb18030"):
        try:
            text = raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
        if re.search(r"[ぁ-んァ-ヶ]", text):
            result = True
            break
    with _LRC_JA_LOCK:
        if len(_LRC_JA_CACHE) >= 4096:
            _LRC_JA_CACHE.clear()
        _LRC_JA_CACHE[key] = result
    return result


def lyrics_of(name: str, updated: float, sources: dict | None = None,
              lrc_ctx: dict | None = None) -> dict:
    """卡片标记要的字段：有没有词、有没有节拍基准、体检数字、体检之后谱或词又没动过，
    外加音频裁判（.lrc 的戳 vs 录音）那一份。路径只在这里解析一次（find_lrc），
    不暴露绝对路径给浏览器。"""
    lrc = find_lrc(name, sources, ctx=lrc_ctx)
    out = {"lrc": Path(lrc).name if lrc else None,
           "downbeat": (ROOT / name / "downbeat.lab").is_file() if name else False,
           "kana": (ROOT / name / "kana.lab").is_file() if name else False,
           "japanese": False,
           "stats": None, "stale": False, "audio": None, "audioStale": False,
           "audioTodo": False}
    if not lrc:
        return out
    out["japanese"] = lrc_is_japanese(lrc)
    st = l_stats(name)
    out["stats"] = st
    try:
        lrc_mtime = Path(lrc).stat().st_mtime
    except OSError:
        lrc_mtime = 0.0
    if st:
        newest = max(updated, lrc_mtime)
        # updated 是秒、st["t"] 是毫秒：体检之后 score.jp 或 .lrc 再被改过，旧数字就不作数
        out["stale"] = newest * 1000 > st.get("t", 0)
    au = a_stats(name)
    out["audio"] = au
    if au:
        # 裁判的 at 是秒。改过 .lrc（比如刚写回平移）、重排过谱、或改过「跳过」，这份数字就是旧的
        out["audioStale"] = (max(updated, lrc_mtime) > au.get("at", 0)
                             or audio_skip_stale(name, au))
    if sources is None:
        sources = load_audio_sources()
    src = (audio_source_of(sources, name.split("·")[0]) or audio_source_of(sources, name))
    out["audioTodo"] = audio_due(lrc, updated, au,
                                 bool(src) and Path(src).is_file(), ROOT / name / "固定调简谱")
    return out


def song_detail(name: str) -> dict | None:
    d = (ROOT / name).resolve()
    if ROOT.resolve() not in d.parents or not d.is_dir():
        return None
    sources = load_audio_sources()
    info = song_summary(d, sources, info_map=load_board().get("info", {}))
    if info is None:
        return None
    # 每个谱面组的 report.json（失败就忽略——各谱组都有 report）
    reports = {}
    for g in info["groups"]:
        rp = d / g / "report.json"
        if rp.exists():
            try:
                reports[g] = json.loads(rp.read_text(encoding="utf-8"))
            except Exception:
                pass
    engine = None
    result = d / "result.json"
    if result.exists():
        try:
            engine = json.loads(result.read_text(encoding="utf-8")).get("source")
        except Exception:
            pass
    src = audio_source_of(sources, name)
    audio_source = ({"path": src, "exists": Path(src).is_file()} if src else None)
    return {**info, "reports": reports, "engine": engine, "audioSource": audio_source}


# ---- 下载：盘上文件名保持 score.*，只在下载时给可读名 ----
# 曲库目录已经承担命名空间（<歌名>/<谱组>/score.*）：改名会同时破坏 CLI、导入、
# 编辑器保存与几百组历史产物，所以只给 HTTP 下载换一个人类可分辨的名字。
DL_MAX_PACK = 100 * 1024 * 1024   # 整组 zip 的原始字节上限
DL_MAX_FILES = 200
MEDIA_TYPES = {
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
    ".wav": "audio/wav", ".mp3": "audio/mpeg", ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8", ".jp": "text/plain; charset=utf-8",
    ".je": "text/plain; charset=utf-8", ".abc": "text/plain; charset=utf-8",
}
_DL_PAGE = re.compile(r"^score(-词)?(?:-(\d+))?\.(svg|png|pdf)$", re.I)
_DL_STAFF = re.compile(r"^staff[-_]?(\d+)?\.(svg|png|pdf|abc)$", re.I)


def media_type(p: Path) -> str:
    return MEDIA_TYPES.get(p.suffix.lower(), "application/octet-stream")


def _dl_safe(s: object) -> str:
    """歌名/组名当文件名用：去 Windows 非法字符与控制字符，限长，空值兜底"""
    s = re.sub(r'[:?*|"<>\\/]', "_", str(s or "").strip())
    s = re.sub(r"[\x00-\x1f\x7f]", "", s)
    s = re.sub(r"\s+", " ", s).strip(" .")
    return (s[:80].rstrip(" .") or "score")


def content_disposition(name: str) -> str:
    """老浏览器要 ASCII 的 filename=，中文/日文名走 RFC 5987 的 filename*=UTF-8''"""
    ext = Path(name).suffix.lower()
    stem = name[:-len(ext)] if ext else name
    ascii_stem = re.sub(r"[^\x20-\x7e]", "", stem)
    ascii_stem = re.sub(r"[-_]{2,}", "-", ascii_stem).strip(" .-_")
    # 纯中文歌名在 ASCII 里几乎不剩字母：退回盘上的基名 score（带页码），
    # 别给老浏览器留一串下划线
    if len(re.sub(r"[^A-Za-z0-9]", "", ascii_stem)) < 3:
        m = re.search(r"-(\d+)$", stem)
        ascii_stem = "score" + ("-" + m.group(1) if m else "")
    fallback = (ascii_stem + ext).replace('"', "_").replace("\\", "_")
    return ('attachment; filename="' + fallback + '"; filename*=UTF-8\'\''
            + quote(name))


def _dl_item(p: Path, base: str) -> dict | None:
    """只认这一组里真正交付的产物：备份 / stale / lab / json 一律不进清单"""
    n = p.name
    if n.startswith(".") or ".bak" in n.lower() or ".stale" in n.lower():
        return None
    if n.lower() == "score.jp":
        label, section = f"{base}-脚本.jp", "简谱脚本"
    elif n.lower() == "score.je.txt":
        label, section = f"{base}-数字谱.txt", "数字谱"
    else:
        m = _DL_PAGE.match(n)
        s = _DL_STAFF.match(n)
        if m:
            lyric, page, ext = bool(m.group(1)), m.group(2), m.group(3).lower()
            label = f"{base}{'-带词' if lyric else ''}{'-' + page if page else ''}.{ext}"
            section = ext.upper()
        elif s:
            page, ext = s.group(1), s.group(2).lower()
            label = f"{base}{'-' + page if page else ''}.{ext}"
            section = "五线谱" if ext == "abc" else ext.upper()
        else:
            return None
    try:
        size = p.stat().st_size
    except OSError:
        return None
    return {"file": n, "label": label, "section": section, "size": size}


def download_items(song: str, group: str) -> dict | None:
    """枚举某组的可下载文件并生成可读名。歌名/组名不许带路径分隔符，
    resolve 后必须仍是产物根下的「歌/组」两级目录，杜绝任意路径读取。"""
    if (not song or not group or "/" in song or "\\" in song
            or "/" in group or "\\" in group):
        return None
    if song.startswith(".") or group.startswith(".") or group.startswith(SKIP_PREFIX):
        return None
    root = ROOT.resolve()
    d = (root / song).resolve()
    if d.parent != root or not d.is_dir():
        return None
    gd = (d / group).resolve()
    if gd.parent != d or not gd.is_dir():
        return None
    # 展示名优先用 ffprobe / result.json 里的标题，没有才退回目录名
    info = song_summary(d, full=False)
    title = (info or {}).get("title") or pretty_song_name(d.name) or d.name
    base = f"{_dl_safe(title)}-{_dl_safe(group)}"
    try:
        entries = sorted(gd.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return None
    files = [it for p in entries if p.is_file()
             for it in [_dl_item(p, base)] if it]
    total = sum(x["size"] for x in files)
    packable = bool(files) and len(files) <= DL_MAX_FILES and total <= DL_MAX_PACK
    return {"base": base, "files": files, "total": total, "packable": packable,
            "packNote": "" if packable or not files else "这组文件太多或太大，请逐个下载"}


# ---- 首页多选批量导出：多首歌 × 每首所有可下载谱组 → 一个跨歌 zip（临时文件流式打包）----
EXPORT_MAX_SONGS = 50
EXPORT_MAX_FILES = 3000
EXPORT_MAX_TOTAL = 500 * 1024 * 1024   # 聚合原始字节上限；新实现不再受单组旧 packable 200/100MB 限制


class ExportBatchError(Exception):
    """批量导出的可预期错误：code 决定 HTTP 状态（400 参数 / 409 无可打包 / 413 超上限）"""

    def __init__(self, msg: str, code: int = 400):
        super().__init__(msg)
        self.code = code
        self.msg = msg


def _batch_arcname(song: str, group: str, label: str, used: set) -> str:
    """zip 内统一 <安全歌名>/<安全谱组>/<安全文件名>。song/group 过 _dl_safe 去分隔符/盘符/..，
    label 是 download_items 用安全 base 拼好的白名单产物名（本就无分隔符），这里再兜底去一次
    路径字符（不做 80 字截断以免切掉扩展名）；used 全局去重，重名在扩展名前加 _2/_3。"""
    d, g = _dl_safe(song), _dl_safe(group)
    fname = re.sub(r'[:?*|"<>\\/\x00-\x1f]', "_", str(label or "")).lstrip("/") or "score"
    stem, ext = Path(fname).stem, Path(fname).suffix
    arc = f"{d}/{g}/{fname}"
    if arc not in used:
        used.add(arc)
        return arc
    i = 2
    while True:
        cand = f"{d}/{g}/{stem}_{i}{ext}"
        if cand not in used:
            used.add(cand)
            return cand
        i += 1


def _batch_note(n_songs: int, groups: list, file_count: int, total_bytes: int,
                skipped: list) -> str:
    """包内 _导出说明.txt：交代范围/时间/跳过清单，明确没有触发任何转写渲染。"""
    L = ["批量导出说明", "=" * 40, "",
         f"导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')}",
         f"歌曲数：{n_songs} 首",
         f"谱组数：{len(groups)} 组",
         f"文件数：{file_count} 个",
         f"总大小：{total_bytes} 字节（约 {total_bytes / 1024 / 1024:.1f} MB）", "",
         "说明：",
         "- 本压缩包仅打包导出时盘上已存在的谱面产物（简谱 score.jp、数字谱 score.je.txt、",
         "  svg/png/pdf、带词/页码变体、五线谱 staff* 与 abc 等白名单文件）。",
         "- 未触发任何转写、重渲染、配词、和弦或题材识别；缺失或不可读的歌/谱组/文件自动跳过，不中断整包。",
         "- 目录结构：<安全歌名>/<安全谱组>/<文件>；同名文件已自动加 _2、_3 后缀去重。", "",
         f"跳过清单（{len(skipped)} 条）："]
    if skipped:
        for it in skipped:
            song = _dl_safe(it.get("song") or "")
            group = _dl_safe(it.get("group") or "")
            reason = str(it.get("reason") or "未知原因")
            L.append(f"- {song + ('/' + group if group else '')}：{reason}")
    else:
        L.append("- 无")
    L.append("")
    return "\n".join(L)


def export_batch(songs):
    """把勾选的多首歌、每首所有可下载谱组打成一个 zip。返回
    (临时 zip 路径, 下载名, 文件数, 总字节, skipped)；可预期问题 raise ExportBatchError。
    候选组只用于枚举，每个 (歌,组) 最终都交 download_items 重新做 containment/白名单/取文件。"""
    # 1) 入参规范化：非空字符串数组、去空白、去重保序、限量
    if not isinstance(songs, list) or not songs:
        raise ExportBatchError("songs 必须是非空歌名数组", 400)
    norm, seen = [], set()
    for x in songs:
        if not isinstance(x, str):
            raise ExportBatchError("songs 必须是非空歌名数组", 400)
        name = x.strip()
        if not name:
            raise ExportBatchError("songs 必须是非空歌名数组", 400)
        if name not in seen:
            seen.add(name)
            norm.append(name)
    if len(norm) > EXPORT_MAX_SONGS:
        raise ExportBatchError(f"一次最多导出 {EXPORT_MAX_SONGS} 首，请减少勾选数量后重试", 400)

    root = ROOT.resolve()
    groups = []        # [(song, group, download_items 结果)]
    skipped = []       # {song, group, reason}
    file_count = 0
    total_bytes = 0

    # 2) 逐歌校验目录 + 枚举真实子目录作为候选组；候选名不信任，最终逐个 download_items 复核
    for song in norm:
        if "/" in song or "\\" in song or song.startswith("."):
            skipped.append({"song": song, "group": "", "reason": "歌名非法（含路径分隔符或为隐藏目录）"})
            continue
        sd = (root / song).resolve()
        if sd.parent != root or not sd.is_dir():
            skipped.append({"song": song, "group": "", "reason": "歌曲目录不存在或不可读"})
            continue
        try:
            candidates = sorted(
                (p.name for p in sd.iterdir()
                 if p.is_dir() and not p.name.startswith(".")
                 and not p.name.startswith(SKIP_PREFIX)),
                key=str.lower)
        except OSError:
            skipped.append({"song": song, "group": "", "reason": "枚举歌曲目录失败"})
            continue
        if not candidates:
            skipped.append({"song": song, "group": "", "reason": "该歌没有可导出的谱组目录"})
            continue
        for group in candidates:
            data = download_items(song, group)
            if data is None:
                skipped.append({"song": song, "group": group, "reason": "谱组不存在或未通过安全校验"})
                continue
            files = data.get("files") or []
            if not files:
                skipped.append({"song": song, "group": group, "reason": "该谱组没有可下载产物"})
                continue
            groups.append((song, group, data))
            file_count += len(files)
            total_bytes += int(data.get("total") or 0)
            # 硬上限在写任何临时文件之前聚合拦截，避免白写一个大 zip
            if file_count > EXPORT_MAX_FILES:
                raise ExportBatchError(
                    f"选中内容文件数超过 {EXPORT_MAX_FILES} 个上限，请减少歌曲后重试", 413)
            if total_bytes > EXPORT_MAX_TOTAL:
                raise ExportBatchError(
                    f"选中内容总大小超过 {EXPORT_MAX_TOTAL // (1024 * 1024)}MB 上限，请减少歌曲后重试", 413)

    # 3) 一首歌/组都没拿到：整包没有意义（skipped 已逐组记录原因）
    if not groups:
        raise ExportBatchError("所选歌曲没有可打包的谱面产物", 409)

    # 4) 临时文件流式 zip（delete=False：回传后由路由 unlink）；写盘失败先清半成品再抛
    tmp = tempfile.NamedTemporaryFile(prefix="export-batch-", suffix=".zip", delete=False)
    tmp_path = tmp.name
    tmp.close()
    used = set()
    written_files = 0
    written_bytes = 0
    try:
        with zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED) as z:
            for song, group, data in groups:
                gd = (root / song / group).resolve()
                for it in data["files"]:
                    full = (gd / it["file"]).resolve()
                    # 写盘前最后一道 containment：枚举后文件可能被删/换成指向目录外的链接，
                    # 这里确认 full 仍在 gd 内且是普通文件，挡住 TOCTOU/符号链接逃逸
                    if gd not in full.parents or not full.is_file():
                        skipped.append({"song": song, "group": group,
                                        "reason": f"文件缺失或越界，已跳过：{it['file']}"})
                        continue
                    arc = _batch_arcname(song, group, it["label"], used)
                    store = full.suffix.lower() in (".png", ".jpg", ".jpeg", ".pdf")
                    z.write(full, arcname=arc,
                           compress_type=zipfile.ZIP_STORED if store else zipfile.ZIP_DEFLATED)
                    written_files += 1
                    written_bytes += int(it.get("size") or 0)
            note = _batch_note(len(norm), groups, written_files, written_bytes, skipped)
            z.writestr(_dl_safe("_导出说明.txt"), note, compress_type=zipfile.ZIP_DEFLATED)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    download_name = _dl_safe(f"批量导出-{len(norm)}首") + ".zip"
    return tmp_path, download_name, written_files, written_bytes, skipped


# ---- 原曲定位：按转写时记下的文件名去曲库里找 ----
# 每首歌转写时 result.json 记了原始音频名（如「千葉紗子 - ひかり.mp3」），audio_sources.json
# 记的是当时的绝对路径。文件被挪走、换机器、或当初就没记路径时，路径失效但文件名还在——
# 这里只用文件名/歌名到音乐目录里列候选，**只读**，不自动改 audio_sources.json。
_SEARCH_SKIP_DIRS = {"$RECYCLE.BIN", "System Volume Information", "Windows", "ProgramData",
                     "Program Files", "Program Files (x86)", "node_modules", ".git",
                     "__pycache__"}
_SEARCH_TTL = 180.0  # 曲库变动不频繁；缓存过期重建一次约 1.3 秒（1.5 万个音频）
_SEARCH_LOCK = threading.Lock()
_SEARCH_CACHE = {"key": None, "at": 0.0, "by_name": {}, "by_stem": {}, "all": [],
                 "count": 0, "roots": [], "buildMs": 0}


def _fold(s: str) -> str:
    """统一大小写与 Unicode 写法（Linux 上 NFC、macOS 上 NFD 的歌名才能对上）"""
    return unicodedata.normalize("NFC", s or "").casefold()


def _basename(p: str) -> str:
    """取文件名：Windows 路径在 Linux 上 Path().name 不会切反斜杠，这里两种分隔符都认"""
    return (p or "").replace("\\", "/").rsplit("/", 1)[-1]


def _stem_of(name: str) -> str:
    """去音频扩展名；「04. Silent love」这种名字里的点不是扩展名，不能当 .suffix 切"""
    stem, ext = os.path.splitext(name)
    return stem if ext.lower() in AUDIO_EXT else name


def _same_file(a: str, b: str) -> bool:
    """同一条路径的两种写法（`//mnt/...` 与 `/mnt/...`、软链接）算同一个文件"""
    if not a or not b:
        return False
    if a == b:
        return True
    try:
        return Path(a).resolve() == Path(b).resolve()
    except (OSError, RuntimeError):
        return False


def _inside(path: str, parent: Path) -> bool:
    try:
        Path(path).resolve().relative_to(parent.resolve())
        return True
    except (OSError, ValueError):
        return False


# ---- 固定授权目录（落盘，跨重启）----
# 环境变量 JP_ALLOWED_ROOTS 只在启动前有效，双击 start-score-browser.cmd 时那个 set 随窗口消失；
# 「本机对话框选过的目录」又只活 4 小时。想长期访问某块音乐盘就写进这个文件：
# 每行一个路径，# 或 ; 开头是注释。同一份文件 Windows / Linux 共用（.gitignore 忽略），
# 读的时候只收「这台机器上确实存在的目录」，另一套系统的路径原样留着、启动时自然跳过。
#
# E3：授权状态属于「设备本地、不可漫游」的数据，落在 STATE_HOME（Windows = %LOCALAPPDATA%，
# 不是会随域漫游的 %APPDATA%）。E2 及以前的 score-browser/allowed_roots.txt 只作只读回退：
# 读得到就照用，第一次写（固定/取消固定）时先把旧内容复制到新位置，旧文件原样保留、不删除。
STATE_HOME, _STATE_INFO = pcfg.resolve_home(pcfg.Home.STATE)
RUNTIME_HOME, _RUNTIME_INFO = pcfg.resolve_home(pcfg.Home.RUNTIME)
LEGACY_FIXED_ROOTS_FILE = pcfg.legacy_fixed_roots_file(HERE)
FIXED_ROOTS_FILE = STATE_HOME / "allowed_roots.txt"
# 「上次实际用的端口」「重启日志」都是运行时状态，不该写代码目录（只读安装 / 多人共用代码树）：
# 落 RUNTIME_HOME；E3 之前的 score-browser/.port 只作只读回退（启动器读）。
PORT_FILE = RUNTIME_HOME / ".port"
LEGACY_PORT_FILE = HERE / ".port"
# 桌面壳会把自己的 server.log 放在这里，重启后的新进程沿用同一份日志，
# 免得日志一半在壳的缓存目录、一半在 RUNTIME_HOME。
RESTART_LOG = (
    Path(os.environ["JIANPU_DESKTOP_LOG"]).expanduser()
    if (os.environ.get("JIANPU_DESKTOP_LOG") or "").strip()
    else RUNTIME_HOME / "server.log"
)
_FIXED_HEADER = "# 固定授权目录：每行一个路径，# 或 ; 开头是注释；本机不存在的行会被跳过。\n"
_FIXED_LOCK = threading.Lock()


def _same_file_path(a: Path, b: Path) -> bool:
    """比较两个授权文件路径（Windows 用 _fixed_key 的小写口径）。"""
    try:
        return _fixed_key(a) == _fixed_key(b)
    except (OSError, ValueError, RuntimeError):
        return False


def fixed_roots_source() -> "tuple[Path, str]":
    """实际读取的授权文件与来源：新位置存在用新位置（"state"），否则旧位置只读回退（"legacy"）。"""
    if _same_file_path(FIXED_ROOTS_FILE, LEGACY_FIXED_ROOTS_FILE):
        return FIXED_ROOTS_FILE, "state"
    try:
        if FIXED_ROOTS_FILE.exists():
            return FIXED_ROOTS_FILE, "state"
    except OSError:
        pass
    try:
        if LEGACY_FIXED_ROOTS_FILE.exists():
            return LEGACY_FIXED_ROOTS_FILE, "legacy"
    except OSError:
        pass
    return FIXED_ROOTS_FILE, "state"


def fixed_roots_status() -> dict:
    """设置页/doctor 用：新位置路径、当前生效文件、是否仍依赖旧位置。"""
    active, source = fixed_roots_source()
    legacy_present = False
    if not _same_file_path(FIXED_ROOTS_FILE, LEGACY_FIXED_ROOTS_FILE):
        try:
            legacy_present = LEGACY_FIXED_ROOTS_FILE.exists()
        except OSError:
            legacy_present = False
    return {
        "file": str(FIXED_ROOTS_FILE),
        "activeFile": str(active),
        "source": source,
        "legacyFile": str(LEGACY_FIXED_ROOTS_FILE) if legacy_present else "",
        "legacyPresent": legacy_present,
    }


def _read_fixed_text(path: Path) -> "str | None":
    """读授权文件：成功返回文本（可能为空串），**读失败返回 None**。

    必须和「空文件」区分开：迁移时若把读失败当成空内容，会写出一个只有表头的新文件，
    而新位置优先级更高，旧授权就被静默遮蔽了。
    """
    try:
        return path.read_text(encoding="utf-8-sig", errors="replace")
    except FileNotFoundError:
        return ""
    except (OSError, ValueError):
        return None


def _write_fixed_atomic(path: Path, text: str) -> bool:
    """同目录临时文件 + fsync + os.replace 原子替换；失败清理临时文件，目标文件不变。

    直接写目标文件时若进程中断，会留下半截文件，而「新位置存在」就优先读它，
    等于用半截内容遮蔽旧授权，所以只做原子写。
    """
    tmp: "str | None" = None
    fd = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".allowed_roots.", suffix=".tmp", dir=str(path.parent))
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fd = None
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
        tmp = None
        return True
    except OSError as e:
        print(f"[pick] 写固定授权失败：{e}", flush=True)
        return False
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        if tmp is not None:
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _ensure_state_fixed_file() -> bool:
    """把旧位置的授权文件复制到 STATE_HOME（只在首次写入时做一次，旧文件保留不删）。

    调用方持 _FIXED_LOCK。返回是否可用（新文件已存在或复制成功）；旧文件读失败时
    **中止迁移**、不创建新文件，否则会用空内容遮蔽旧授权。
    """
    if _same_file_path(FIXED_ROOTS_FILE, LEGACY_FIXED_ROOTS_FILE):
        return True
    try:
        if FIXED_ROOTS_FILE.exists():
            return True
    except OSError:
        return False
    try:
        if not LEGACY_FIXED_ROOTS_FILE.exists():
            return True
    except OSError:
        return True
    old = _read_fixed_text(LEGACY_FIXED_ROOTS_FILE)
    if old is None:
        print(f"[pick] 读不到旧授权文件 {LEGACY_FIXED_ROOTS_FILE}，已放弃迁移"
              f"（不会创建新文件）；检查文件权限后重试", flush=True)
        return False
    body = "".join(l + "\n" for l in _parse_fixed_lines(old))
    if not _write_fixed_atomic(FIXED_ROOTS_FILE, _FIXED_HEADER + body):
        return False
    print(f"[pick] 固定授权已复制到新位置（{FIXED_ROOTS_FILE}）；旧文件保留：{LEGACY_FIXED_ROOTS_FILE}",
          flush=True)
    return True


def _parse_fixed_lines(text: str) -> list[str]:
    out: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith(";"):
            continue
        out.append(line)
    return out


_FIXED_READ_WARNED = False


def _fixed_root_lines() -> list[str]:
    """文件里的原始路径行（可能含不存在 / 属于另一操作系统的路径）。

    新位置存在但读不到时回退旧位置（只报一次），避免一次权限问题让固定授权「凭空消失」；
    两边都读不到就按无固定授权处理，但绝不清空 / 重建文件。
    """
    global _FIXED_READ_WARNED
    active, src = fixed_roots_source()
    text = _read_fixed_text(active)
    if text is None and src == "state" and not _same_file_path(active, LEGACY_FIXED_ROOTS_FILE):
        legacy = _read_fixed_text(LEGACY_FIXED_ROOTS_FILE)
        if legacy is not None:
            if not _FIXED_READ_WARNED:
                print(f"[pick] 读不到 {active}，暂用旧位置 {LEGACY_FIXED_ROOTS_FILE} 的授权", flush=True)
                _FIXED_READ_WARNED = True
            text = legacy
    if text is None:
        if not _FIXED_READ_WARNED:
            print(f"[pick] 读不到固定授权文件 {active}：本次按无固定授权处理（不会清空文件）", flush=True)
            _FIXED_READ_WARNED = True
        return []
    return _parse_fixed_lines(text)


def _fixed_path(line: str) -> Path | None:
    try:
        return Path(os.path.expandvars(line)).expanduser()
    except (OSError, ValueError, RuntimeError):
        return None


def _fixed_key(p: Path) -> str:
    try:
        rp = p.resolve(strict=False)
    except (OSError, ValueError, RuntimeError):
        rp = p
    return str(rp).lower() if IS_WIN else str(rp)


def fixed_roots() -> list[Path]:
    """文件里「本机确实存在」的目录（已解析、去重）。"""
    out: list[Path] = []
    seen: set[str] = set()
    for line in _fixed_root_lines():
        p = _fixed_path(line)
        if p is None:
            continue
        try:
            if not p.is_dir():
                continue
            rp = p.resolve(strict=False)
        except (OSError, ValueError, RuntimeError):
            continue
        key = str(rp).lower() if IS_WIN else str(rp)
        if key not in seen:
            seen.add(key)
            out.append(rp)
    return out


def fixed_roots_view() -> list[dict]:
    """设置页用：文件里的全部条目 + 本机是否存在（不存在的不参与授权）。"""
    rows: list[dict] = []
    seen: set[str] = set()
    for line in _fixed_root_lines():
        p = _fixed_path(line)
        key = _fixed_key(p) if p is not None else line
        if key in seen:
            continue
        seen.add(key)
        exists = False
        try:
            exists = bool(p is not None and p.is_dir())
        except (OSError, ValueError):
            exists = False
        rows.append({"path": str(p) if p is not None else line, "exists": exists})
    return rows


def fixed_add_root(path) -> str:
    """把「服务端自己弹框选出来的目录」写进固定授权文件（幂等），并即时生效。"""
    try:
        d = Path(str(path)).expanduser().resolve(strict=True)
    except (OSError, ValueError, RuntimeError):
        return ""
    if not d.is_dir():
        return ""
    key = _fixed_key(d)
    with _FIXED_LOCK:
        # 只要发生固定动作就先确保迁移完成：即使要固定的目录本来就在旧文件里，
        # 也应该把旧内容搬到新位置，否则「固定」看起来成功、文件却还在旧位置。
        if not _ensure_state_fixed_file():
            return ""
        current = _read_fixed_text(FIXED_ROOTS_FILE)
        if current is None:
            print(f"[pick] 读不到 {FIXED_ROOTS_FILE}，未做修改", flush=True)
            return ""
        lines = _parse_fixed_lines(current)
        already = False
        for line in lines:
            p = _fixed_path(line)
            if p is not None and _fixed_key(p) == key:
                already = True
                break
        if not already:
            lines.append(str(d))
            if not _write_fixed_atomic(FIXED_ROOTS_FILE, _FIXED_HEADER + "".join(l + "\n" for l in lines)):
                return ""
        # 文件里已经有也照样重建一次：入口可能是「先手工写文件、再点固定」，两边结果要一致。
        ALLOWED_STATIC_ROOTS[:] = _default_allowed_roots()   # 立即生效，不必重启
    print(f"[pick] 已固定（{FIXED_ROOTS_FILE.name}）：{d}", flush=True)
    return str(d)


def fixed_remove_root(path) -> bool:
    """从固定授权文件里删掉一条（只减不增：按内容匹配，不会写进任何新路径）。"""
    try:
        target = _fixed_key(Path(str(path)).expanduser())
    except (OSError, ValueError, RuntimeError):
        return False
    with _FIXED_LOCK:
        active, _src = fixed_roots_source()
        current = _read_fixed_text(active)
        if current is None:
            print(f"[pick] 读不到 {active}，未做修改", flush=True)
            return False
        lines: list[str] = []
        hit = False
        for line in _parse_fixed_lines(current):
            p = _fixed_path(line)
            if p is not None and _fixed_key(p) == target:
                hit = True
                continue
            lines.append(line)
        if not hit:
            return False
        body = _FIXED_HEADER + "".join(l + "\n" for l in lines)
        if not _ensure_state_fixed_file():
            return False
        if _read_fixed_text(FIXED_ROOTS_FILE) is None:
            print(f"[pick] 读不到 {FIXED_ROOTS_FILE}，未做修改", flush=True)
            return False
        if not _write_fixed_atomic(FIXED_ROOTS_FILE, body):
            return False
        ALLOWED_STATIC_ROOTS[:] = _default_allowed_roots()
    print(f"[pick] 已取消固定：{target}", flush=True)
    return True


# ---- 本地文件访问允许根（纵深 + 明确业务边界；远程跨站/CSRF 已由 Host/Origin 门禁拦截）----
# 不做 /mnt 或整盘通配：默认只含确定的业务目录；其他数据盘/挂载（/mnt/d、/mnt/project 非产物子树、
# Win 盘符、自定义媒体库）用环境变量 JP_ALLOWED_ROOTS（os.pathsep 分隔）或
# 固定授权文件 allowed_roots.txt（每行一个，跨重启有效）显式声明，不自动授权整盘。
def _default_allowed_roots() -> list[Path]:
    roots = [ROOT, HERE.parent, pcfg.user_music_dir()]
    if not IS_WIN:
        # 已知单机媒体挂载约定：仅显式这一个目录、且存在才加入；不枚举 /mnt 下全部挂载点。
        music_mnt = pcfg.LINUX_MUSIC_MOUNT
        if music_mnt.is_dir():
            roots.append(music_mnt)
    for v in os.environ.get("JP_ALLOWED_ROOTS", "").split(os.pathsep):
        v = v.strip()
        if v:
            roots.append(Path(v).expanduser())
    roots.extend(fixed_roots())      # 固定授权文件：跨重启有效，只收本机存在的目录
    out: list[Path] = []
    seen: set[str] = set()
    for r in roots:
        try:
            rp = r.resolve(strict=False)
        except (OSError, ValueError, RuntimeError):
            continue
        key = str(rp).lower() if IS_WIN else str(rp)
        if key not in seen:
            seen.add(key)
            out.append(rp)
    return out


ALLOWED_STATIC_ROOTS = _default_allowed_roots()

# 403 文案统一口径：授权边界只在服务端，网页里点不出新授权；要加目录得走对话框 + 固定，或改环境变量。
ALLOWED_ROOTS_HINT = (
    "如需长期访问其他目录（如另一块音乐盘）：在设置页「选择目录并授权」后点「📌 固定」，"
    "会写进本机授权状态文件 allowed_roots.txt（固定在用户状态目录，跨重启有效）；"
    f"也可以在启动前设环境变量 JP_ALLOWED_ROOTS（多个目录用 {os.pathsep} 分隔）；"
    "授权只能由服务端决定，网页里无法凭一个路径临时扩大。"
)


_ROOTS_LOCK = threading.Lock()
_AUDIO_ROOTS_CACHE: dict = {"key": None, "files": [], "dirs": []}
_AUDIO_SOURCES = None   # 由 ROOT 决定，下面取值时按需取一次


def _audio_roots_key():
    """audio_sources.json 的 mtime/size：登记变了才重算根集合。"""
    try:
        st = (ROOT / "audio_sources.json").stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _audio_runtime_roots() -> tuple[list[Path], list[Path]]:
    """audio_sources.json 显式登记音源 → (精确文件根, 其父目录媒体根)。
    双系统按当前平台栏取路径；登记是用户转写/定位原曲时的显式授权，只到文件与父目录，不向上扩展祖先。
    结果按登记文件的 mtime/size 缓存，且在这里就把 realpath 算好——根来自配置而不是请求参数，
    缓存解析结果不会放宽判定；但每次都把几百个根重新 realpath，Windows 上一首歌要 0.25s，
    曲库列表 339 首就是几十秒（/api/songs 从半秒变五十多秒的真凶）。"""
    key = _audio_roots_key()
    with _ROOTS_LOCK:
        if not (key is not None and _AUDIO_ROOTS_CACHE["key"] == key):
            # 整段重算都放在锁里：曲库列表用 4 个线程，如果只锁缓存检查，
            # 冷启动时 4 个线程会同时把几百条登记路径各 resolve 一遍。
            files: list[Path] = []
            dirs: list[Path] = []
            try:
                m = load_audio_sources()
            except Exception:
                m = {}
            for name in list(m.keys()):
                src = audio_source_of(m, name)
                if not src:
                    continue
                p = Path(src).expanduser()
                try:
                    # 登记项末分量是链接就不给文件根（只留父目录 containment），与逐次判定时的口径一致
                    if not p.is_symlink():
                        files.append(p.resolve(strict=False))
                except (OSError, ValueError, RuntimeError):
                    pass
                try:
                    dirs.append(p.parent.resolve(strict=False))
                except (OSError, ValueError, RuntimeError):
                    pass
            files = _dedup_paths(files)
            dirs = _dedup_paths(dirs)
            _AUDIO_ROOTS_CACHE.update(key=key, files=files, dirs=dirs)
        return _AUDIO_ROOTS_CACHE["files"], _AUDIO_ROOTS_CACHE["dirs"]


def _dedup_paths(items: list[Path]) -> list[Path]:
    seen: set[str] = set()
    out: list[Path] = []
    for it in items:
        k = str(it).lower() if IS_WIN else str(it)
        if k not in seen:
            seen.add(k)
            out.append(it)
    return out


def _within_roots(target: Path, dir_roots, file_roots, *, resolved: bool = False) -> bool:
    """resolved=True 表示两边的根已经 expanduser+realpath 过（静态根/登记音源走这条快路）；
    默认 False 保持逐次解析，Grant 自带的根走这条。"""
    try:
        t = target.resolve(strict=False)
    except (OSError, ValueError, RuntimeError):  # RuntimeError：符号链接循环/ELOOP
        return False
    for f in file_roots or ():  # 精确文件根：仅普通登记文件；符号链接不做 resolve 相等短路（防链接到授权目录外逃逸），统一交父目录 realpath containment
        try:
            fp = Path(f)
            if resolved:
                if t == fp:
                    return True
                continue
            if fp.is_symlink():
                continue
            if t == fp.resolve(strict=False):
                return True
        except (OSError, ValueError, RuntimeError):
            continue
    for r in dir_roots or ():  # 目录根：target 等于根或在其子树内（realpath，symlink/循环解析失败落到根外）
        try:
            rr = Path(r) if resolved else Path(r).resolve(strict=False)
            t.relative_to(rr)
            return True
        except (OSError, ValueError, RuntimeError):
            continue
    return False


def is_path_allowed(path, *, extra_dirs=(), extra_files=(),
                    use_audio_sources: bool = True) -> bool:
    """用户/HTTP 提供的本地路径是否在明确授权范围内（统一 realpath 判定）。

    静态业务根 ALLOWED_STATIC_ROOTS（产物/项目/媒体/JP_ALLOWED_ROOTS 配置）；
    extra_dirs/extra_files 为当次浏览选择/导入目录等调用方显式授权；
    audio_sources 登记音源：文件本身 + 其父目录（不向上扩展）。
    上传暂存 ROOT/.uploads 是产物 ROOT 内的普通子目录，随 ROOT 静态根授权，
    不另设独立根、也不从暂存路径反推祖先；所有判定基于 realpath，
    符号链接/循环链接解析后的真实路径落在授权根之外（或解析失败）即拒绝。
    根集合在这里先解析好（静态根 import 时已解析、登记音源按登记文件缓存），
    只有当次的 extra_* 与目标本身走实时 realpath。"""
    if not path or not str(path).strip():
        return False
    dirs: list[Path] = list(ALLOWED_STATIC_ROOTS)
    files: list[Path] = []
    if use_audio_sources:
        af, ad = _audio_runtime_roots()
        files += af
        dirs += ad
    for x in extra_dirs or ():
        try:
            dirs.append(Path(x).expanduser().resolve(strict=False))
        except (OSError, ValueError, RuntimeError):
            continue
    for x in extra_files or ():
        try:
            p = Path(x).expanduser()
            if p.is_symlink():
                continue
            files.append(p.resolve(strict=False))
        except (OSError, ValueError, RuntimeError):
            continue
    return _within_roots(Path(path).expanduser(), dirs, files, resolved=True)


# ---- 本机对话框亲手选过的音频（TTL 白名单）----
# 「用户在操作系统对话框里选中的文件」本身就是授权：不需要再让用户去改 JP_ALLOWED_ROOTS。
# 只记那个文件与它所在的目录（不向上扩展祖先，与登记音源同口径），进程内存保存、带 TTL 与条数上限，
# 重启即清。判定口径与 is_path_allowed 一致：realpath containment。
_PICKED_LOCK = threading.Lock()
_PICKED: dict[str, tuple[float, bool]] = {}   # realpath -> (过期时刻 monotonic, 是否目录)
_PICKED_TTL = 4 * 3600.0
_PICKED_MAX = 32


def _picked_prune(now: float) -> None:
    for k in [k for k, (exp, _) in _PICKED.items() if exp <= now]:
        _PICKED.pop(k, None)


def picked_allow_file(path) -> None:
    """记住本机对话框选中的音频与其父目录（TTL 内可用于浏览 / 试听 / 入队）。"""
    try:
        f = Path(path).expanduser().resolve(strict=False)
    except (OSError, ValueError, RuntimeError):
        return
    now = time.monotonic()
    with _PICKED_LOCK:
        _picked_prune(now)
        _PICKED[str(f)] = (now + _PICKED_TTL, False)
        try:
            _PICKED[str(f.parent)] = (now + _PICKED_TTL, True)
        except (OSError, ValueError, RuntimeError):
            pass
        while len(_PICKED) > _PICKED_MAX:      # dict 保序，先塞进来的先淘汰
            _PICKED.pop(next(iter(_PICKED)))
    print(f"[pick] 已授权（{_PICKED_TTL / 3600:.0f}h）：{f}", flush=True)


def picked_allowed(path) -> bool:
    """路径是否落在「本机对话框选过」的文件/目录里（realpath，不向上扩展）。"""
    try:
        t = Path(path).expanduser().resolve(strict=False)
    except (OSError, ValueError, RuntimeError):
        return False
    now = time.monotonic()
    with _PICKED_LOCK:
        _picked_prune(now)
        items = list(_PICKED.items())
    for k, (_, is_dir) in items:
        try:
            if is_dir:
                t.relative_to(Path(k))
                return True
            if t == Path(k):
                return True
        except (OSError, ValueError, RuntimeError):
            continue
    return False


def picked_allow_root(path) -> str:
    """记住本机「选择目录」授权过的目录：TTL 内其真实子树都能浏览 / 试听 / 导入 / 入队。

    与 picked_allow_file 同一张表、同一份 TTL 与条数上限；区别只是这里登记的是目录本身
    （递归），所以设置页「选目录」一次就能把整块盘用起来，不必逐首歌点「本机选择…」。
    返回规范化后的目录路径；不是目录 / 解析失败返回空串。"""
    try:
        d = Path(path).expanduser().resolve(strict=True)
    except (OSError, ValueError, RuntimeError):
        return ""
    if not d.is_dir():
        return ""
    now = time.monotonic()
    with _PICKED_LOCK:
        _picked_prune(now)
        _PICKED[str(d)] = (now + _PICKED_TTL, True)
        while len(_PICKED) > _PICKED_MAX:
            _PICKED.pop(next(iter(_PICKED)))
    print(f"[pick] 目录已授权（{_PICKED_TTL / 3600:.0f}h）：{d}", flush=True)
    return str(d)


def picked_grants() -> list[dict]:
    """当前进程里仍然有效的本机授权（设置页列表用）。目录在前，同类型按剩余时间排。"""
    now = time.monotonic()
    with _PICKED_LOCK:
        _picked_prune(now)
        rows = [(k, exp, is_dir) for k, (exp, is_dir) in _PICKED.items()]
    rows.sort(key=lambda r: (not r[2], r[1]))
    fixed_keys = {_fixed_key(r) for r in fixed_roots()}
    return [{"path": k, "dir": is_dir, "expiresIn": max(0, int(exp - now)),
             "fixed": bool(is_dir and _fixed_key(Path(k)) in fixed_keys)}
            for k, exp, is_dir in rows]


def picked_revoke(path) -> bool:
    """撤掉一条本机授权。只减不增，所以允许浏览器传路径；不存在返回 False。"""
    try:
        t = str(Path(path).expanduser().resolve(strict=False))
    except (OSError, ValueError, RuntimeError):
        return False
    with _PICKED_LOCK:
        return _PICKED.pop(t, None) is not None


def _picked_dirs() -> list[str]:
    """当前仍然有效的「目录」授权（给来源授权判定当递归根用）。"""
    now = time.monotonic()
    with _PICKED_LOCK:
        _picked_prune(now)
        return [k for k, (_, is_dir) in _PICKED.items() if is_dir]


def _native_pick_available() -> bool:
    """本机对话框是否可用（无桌面会话 / 缺后端时为 False）。设置页据此提示按钮能不能用。"""
    import native_pick
    return native_pick.available()


# ---- 3B：短期选择授权（服务端签发 / 校验；nonce 只管已授权范围内的临时选择）----
# 原则：根只能来自已验证集合（静态配置根、登记音源目录、原生对话框回调等），
# 浏览器自报 path / extra_dirs 一律不作为授权根。本表按进程内存保存，短 TTL、可撤销、不落盘。
_SEL_OPS = frozenset({"read_dir", "read_script", "read_media", "lrc_read",
                      "import_source", "open_location", "registry_write"})
_SEL_TTL = 900.0
_SEL_MAX_ROOTS = 64        # 单个 Grant 的 roots/files 上限
_SEL_MAX_GRANTS = 512      # _SELECTIONS 总量上限
_SEL_MAX_INPUT = 256       # 每次签发最多消费的 roots / files / ops 条目（防超大或无限 iterable）
_SEL_MAX_STR = 4096        # 单个路径字符串长度上限
_SEL_MAX_ID = 128          # session_id / platform / version 长度上限
_SEL_LOCK = threading.Lock()
_SELECTIONS: dict[str, dict] = {}
# 进程级服务端身份，不是浏览器会话：loopback 单用户应用里，隔离边界实际是 nonce 本身，
# 持有有效 nonce 的请求方即可使用该 Grant（明确取舍）。仅服务端持有，绝不从 HTTP 读取。
_SEL_SERVER_SESSION = secrets.token_urlsafe(18)


def _sel_take(it, limit: int) -> list | None:
    """有界消费 iterable：最多取 limit 个，发现更多即返回 None（整单拒绝），防超大 / 无限输入。
    迭代器本身抛异常（不是不可迭代，而是迭代途中出错）也整单拒绝；不吞 BaseException（中断仍可退出）。"""
    if it is None:
        return []
    out = []
    try:
        for x in it:
            if len(out) >= limit:
                return None
            out.append(x)
    except Exception:  # TypeError 不可迭代，或迭代器内部异常 → 拒绝
        return None
    return out


def _op_allowed(path, op: str, *, dirs=(), files=()) -> bool:
    """单一 Op 的最小判定：只在该 Op 允许的根 / 文件集合内放行，不因 read_dir 放行而派生其他 Op。
    这里只针对 Grant 自身声明的根（不叠加全局静态根），跨出 Grant 范围必须被拒。"""
    if op not in _SEL_OPS or not path or not str(path).strip():
        return False
    target = Path(path).expanduser()
    return _within_roots(target, [Path(x) for x in dirs], [Path(x) for x in files])


def _sel_norm(paths, *, kind: str) -> list[str] | None:
    """有界消费并规范化 roots/files：每项必须是非空 str/Path 且不超长度上限，
    expanduser + resolve(strict=False)；异常 / 循环链接 / 任一无效条目都整批拒绝（None）。
    kind="dir" 为目录根（存在则必须是目录），kind="file" 为精确文件根（存在则必须是普通文件，不扩父目录）。"""
    if kind not in ("dir", "file"):
        return None
    items = _sel_take(paths, _SEL_MAX_INPUT)
    if items is None:
        return None
    out: list[str] = []
    seen: set[str] = set()
    for raw in items:
        if not isinstance(raw, (str, Path)):
            return None
        s = str(raw).strip()
        if not s or len(s) > _SEL_MAX_STR:
            return None
        try:
            src = Path(s).expanduser()
            is_link = src.is_symlink()          # 末分量是否为符号链接（含悬空）
            exists = src.exists()              # 跟随链接后目标是否存在
            rp = src.resolve(strict=False)
        except (OSError, ValueError, RuntimeError):
            return None
        if is_link:
            # 精确文件根不接受 symlink（含悬空）：授权的是链接目标，目标可变不可信。
            if kind == "file":
                return None
            # 目录根允许非悬空 symlink（按 realpath 授权）；悬空 symlink 目标可变，不当普通不存在路径放行。
            if not exists:
                return None
        elif exists and ((kind == "dir" and not rp.is_dir())
                         or (kind == "file" and not rp.is_file())):
            return None  # 类型约束：目录根须是目录、精确文件根须是普通文件
        key = str(rp)
        if key in seen:
            continue
        seen.add(key)
        out.append(key)
    return out


def _sel_ttl_ok(ttl) -> bool:
    if ttl is None:
        return True
    if isinstance(ttl, bool) or not isinstance(ttl, (int, float)):
        return False
    try:
        f = float(ttl)
    except (OverflowError, ValueError):  # 巨大 int 等无法转 float
        return False
    return f == f and abs(f) != float("inf")  # 拒 NaN / ±Infinity


def selection_open(*, session_id: str, roots, ops, files=(), ttl: float | None = None,
                   platform: str | None = None, version: str | None = None,
                   song: str | None = None) -> dict | None:
    """签发一个短期选择 Grant。session_id 必须由服务端生成后传入；roots 必须来自已验证集合，
    本函数只做最小 Op 授权的记录，不把任意客户端路径变成授权根（调用方负责来源校验）。
    platform/version 用于 audio_registry 类登记：登记换栏 / 路径 / 版本后旧 Grant 应失效。
    song 用于 registry_write：绑定具体歌曲目录（规范化 realpath），消费时歌曲不一致即拒。
    返回的是独立副本：调用方改它不会改服务端记录。"""
    if (not isinstance(session_id, str) or not session_id.strip()
            or len(session_id) > _SEL_MAX_ID or not _sel_ttl_ok(ttl)):
        return None
    for label in (platform, version):  # 绑定字段：可缺省，给了就必须是限长字符串
        if label is not None and (not isinstance(label, str) or len(label) > _SEL_MAX_ID):
            return None
    song_norm = None
    if song:
        try:
            song_norm = str(Path(song).expanduser().resolve(strict=False))
        except (OSError, ValueError, RuntimeError):
            return None
    op_list = _sel_take(ops, _SEL_MAX_INPUT)
    if not op_list or any(o not in _SEL_OPS for o in op_list):  # 未知 Op / 非字符串 / 过多：整单拒绝
        return None
    want = list(dict.fromkeys(op_list))
    root_list = _sel_norm(roots, kind="dir")
    file_list = _sel_norm(files, kind="file")
    if root_list is None or file_list is None:
        return None
    if (not root_list and not file_list) or len(root_list) + len(file_list) > _SEL_MAX_ROOTS:
        return None
    now = time.time()
    ttl_s = _SEL_TTL if ttl is None else min(max(float(ttl), 1.0), _SEL_TTL)
    grant = {"id": secrets.token_hex(8), "nonce": secrets.token_urlsafe(18),
             "session_id": str(session_id), "ops": want,
             "roots": root_list, "files": file_list,
             "platform": platform, "version": version, "song": song_norm,
             "issued_at": now, "expires_at": now + ttl_s, "revoked": False}
    with _SEL_LOCK:
        # 先清过期；仍满则拒绝签发，不淘汰仍有效的 Grant
        for k in [k for k, g in _SELECTIONS.items() if g["expires_at"] <= now]:
            del _SELECTIONS[k]
        if len(_SELECTIONS) >= _SEL_MAX_GRANTS:
            return None
        _SELECTIONS[grant["nonce"]] = grant
    view = dict(grant)  # 返回独立副本：list 字段另建，改返回值不改服务端记录
    view["ops"] = list(grant["ops"])
    view["roots"] = list(grant["roots"])
    view["files"] = list(grant["files"])
    return view


def selection_check(nonce: str, session_id: str, path: str, op: str,
                    *, platform: str | None = None, version: str | None = None,
                    consume: bool = True) -> tuple[bool, str]:
    """校验一次性 nonce + 会话 + Op + 路径是否仍在有效 Grant 内；过期 / 撤销 / 重放 / 越界都拒绝。
    只有校验全部通过才消费 nonce；错误会话 / Op / 路径不消费。consume=False 供只读导航（浏览）
    在同一有效 Grant 内多次校验，仍受 TTL / 撤销 / 越界约束，到期即失效。
    Grant 绑定了 platform/version 时，调用方必须传当前值且严格一致（当前登记状态由 3C 服务端提供，
    不信任 HTTP 自报）；未绑定的字段不要求。"""
    if not nonce or not session_id:
        return False, "缺少 nonce 或会话"
    with _SEL_LOCK:
        grant = _SELECTIONS.get(nonce)
        if grant is None:
            return False, "nonce 无效或已使用"
        if grant["revoked"]:
            return False, "Grant 已撤销"
        if time.time() >= grant["expires_at"]:
            del _SELECTIONS[nonce]
            return False, "Grant 已过期"
        if grant["session_id"] != session_id:
            return False, "会话不匹配"
        if op not in grant["ops"]:
            return False, "Op 未授权"
        if grant.get("platform") is not None and grant["platform"] != platform:
            return False, "登记平台已变化"
        if grant.get("version") is not None and grant["version"] != version:
            return False, "登记版本已变化"
        dirs = [Path(r) for r in grant["roots"]]
        files = [Path(f) for f in grant["files"]]
        if not _op_allowed(path, op, dirs=dirs, files=files):
            return False, "路径超出授权范围"
        if consume:
            del _SELECTIONS[nonce]  # 一次性：仅全部校验通过才消费，防重放
        return True, "ok"


def selection_authorize_import(nonce: str, src: Path,
                               *, platform: str | None = None,
                               version: str | None = None,
                               op: str = "import_source",
                               song: str | Path | None = None) -> tuple[list[str], list[str]] | None:
    """导入 / 登记专用原子操作：锁内完成 校验→快照→消费 nonce，避免先校验后取快照的竞态，
    且不绕过 platform/version/song 绑定与路径校验。失败不消费 nonce；成功才消费并返回 roots/files 快照。"""
    if not nonce:
        return None
    with _SEL_LOCK:
        grant = _SELECTIONS.get(nonce)
        if grant is None or grant["revoked"] or time.time() >= grant["expires_at"]:
            return None
        if grant["session_id"] != _SEL_SERVER_SESSION or op not in grant["ops"]:
            return None
        if op == "registry_write":
            # 登记类授权必须同时绑定平台与登记版本；缺任一或当前值无法确定（None）都拒绝。
            if platform is None or version is None:
                return None
            if grant.get("platform") != platform or grant.get("version") != version:
                return None
        else:
            if grant.get("platform") is not None and grant["platform"] != platform:
                return None
            if grant.get("version") is not None and grant["version"] != version:
                return None
        # 歌曲绑定：Grant 绑了具体歌曲目录时（registry_write），当前请求必须是同一首，否则不消费。
        bound_song = grant.get("song")
        if bound_song is not None:
            if song is None:
                return None
            try:
                cur_song = str(Path(song).expanduser().resolve(strict=False))
            except (OSError, ValueError, RuntimeError):
                return None
            if cur_song != bound_song:
                return None
        if not _op_allowed(str(src), op,
                           dirs=[Path(r) for r in grant["roots"]],
                           files=[Path(f) for f in grant["files"]]):
            return None
        snap = (list(grant["roots"]), list(grant["files"]))
        del _SELECTIONS[nonce]  # 同一临界区内消费
        return snap


def selection_revoke(nonce: str) -> bool:
    with _SEL_LOCK:
        grant = _SELECTIONS.get(nonce)
        if not grant:
            return False
        grant["revoked"] = True
        return True


def _bad_search_root(p: Path, home: Path) -> bool:
    """太宽/纯系统的目录不扫：/tmp 动辄几十万文件，盘根和系统目录更不用说了"""
    if p == Path(p.anchor) or p.name in _SEARCH_SKIP_DIRS:
        return True
    if str(p) in {"/tmp", "/var/tmp", "/proc", "/sys", "/dev", "/home", "/root", str(home)}:
        return True
    try:
        if ROOT.resolve() in p.parents and p != (ROOT / ".uploads").resolve():
            return True
    except OSError:
        pass
    return False


def _library_root(paths: list[str]) -> Path | None:
    """已定位过的音频所在目录的共同祖先＝曲库根。

    Windows 没有 /mnt/music 这种固定起点，记录里只有具体专辑目录，不往上收一层
    就只能搜到「以前手动点过的那几张」，邻近专辑永远搜不到。只认本机写法的路径
    （双系统共用 audio_sources.json，另一套的路径混进来会把祖先算成空）。
    """
    parts: list[tuple[str, ...]] = []
    for p in paths:
        if not p or _looks_windows(p) != IS_WIN:
            continue
        d = Path(p).parent
        # 盘根/相对路径不当种子：一颗就能把共同祖先拉到盘根，然后被护栏整个拒掉
        if not d.is_absolute() or len(d.parts) < 2:
            continue
        parts.append(d.parts)
    if not parts:
        return None
    common = parts[0]
    for xs in parts[1:]:
        n = 0
        while n < len(common) and n < len(xs) and os.path.normcase(common[n]) == os.path.normcase(xs[n]):
            n += 1
        common = common[:n]
    return Path(*common) if common else None


def _audio_search_roots() -> list[Path]:
    """搜索起点：音乐库 + 提过的上传目录 + 历史上转写用过的目录（换歌库/移动硬盘时靠它）"""
    env = os.environ.get("AUDIO_SEARCH_ROOTS", "")
    cands: list[Path] = []
    if env.strip():
        cands = [Path(p) for p in env.split(os.pathsep) if p.strip()]
    else:
        cands.append(Path.home() / "Music")
        if not IS_WIN:
            # 这台机器的音乐盘（Windows 侧是 D: 之类，不能整盘扫，靠下面记录的父目录）
            cands.append(Path("/mnt/music"))
        cands.append(ROOT / ".uploads")
        seen: list[str] = []
        for entry in load_audio_sources().values():
            src = source_path(entry)
            if src:
                cands.append(Path(src).parent)
                seen.append(src)
        for j in JOBS:
            if j.get("audio"):
                cands.append(Path(j["audio"]).parent)
                seen.append(j["audio"])
        lib = _library_root(seen)
        if lib:
            cands.append(lib)
    home = Path.home().resolve()
    out: list[Path] = []
    for p in cands:
        try:
            p = p.expanduser().resolve()
        except (OSError, RuntimeError):
            continue
        if not p.is_dir() or _bad_search_root(p, home):
            continue
        if any(p == r or r in p.parents for r in out):
            continue  # 已经在某个起点里面
        out = [r for r in out if not (r in p.parents)]
        out.append(p)
    return out


def _walk_audio(root: Path):
    """逐个列出音频文件（不跟软链接，跳过隐藏目录与回收站/程序目录）"""
    stack = [root]
    while stack:
        d = stack.pop()
        try:
            it = os.scandir(d)
        except OSError:
            continue
        with it:
            for e in it:
                try:
                    if e.is_dir(follow_symlinks=False):
                        if e.name.startswith(".") or e.name in _SEARCH_SKIP_DIRS:
                            continue
                        stack.append(Path(e.path))
                    elif e.is_file(follow_symlinks=False):
                        if os.path.splitext(e.name)[1].lower() not in AUDIO_EXT:
                            continue
                        st = e.stat(follow_symlinks=False)
                        yield e.name, e.path, st.st_size, st.st_mtime
                except OSError:
                    continue


def _audio_index() -> dict:
    roots = _audio_search_roots()
    key = tuple(str(r) for r in roots)
    now = time.monotonic()
    with _SEARCH_LOCK:
        c = _SEARCH_CACHE
        if c["key"] == key and now - c["at"] < _SEARCH_TTL:
            return c
        t0 = time.perf_counter()
        by_name: dict[str, list] = {}
        by_stem: dict[str, list] = {}
        allrecs: list[dict] = []
        for root in roots:
            for name, path, size, mtime in _walk_audio(root):
                rec = {"path": path, "name": name, "size": size, "mtime": mtime}
                by_name.setdefault(_fold(name), []).append(rec)
                by_stem.setdefault(_fold(os.path.splitext(name)[0]), []).append(rec)
                allrecs.append(rec)
        c.update(key=key, at=now, by_name=by_name, by_stem=by_stem, all=allrecs,
                 count=len(allrecs), roots=[str(r) for r in roots],
                 buildMs=round((time.perf_counter() - t0) * 1000))
        return c


def _invalidate_audio_index() -> None:
    with _SEARCH_LOCK:
        _SEARCH_CACHE["key"] = None


def find_audio(song_name: str, q: str = "") -> dict | None:
    """给一首歌找原曲候选。q 为空：先按 result.json 记的音频名精确找，找不到再按歌名搜。"""
    d = (ROOT / song_name).resolve()
    if ROOT.resolve() not in d.parents or not d.is_dir():
        return None
    result: dict = {}
    rp = d / "result.json"
    if rp.exists():
        try:
            result = json.loads(rp.read_text(encoding="utf-8"))
        except Exception:
            result = {}
    sources = load_audio_sources()
    recorded = (audio_source_of(sources, song_name)
                or audio_source_of(sources, song_name.split("·")[0]))
    base = song_name
    for suffix in (STEM_SUFFIX, "·完整单旋律", "·双声部"):
        if base.endswith(suffix):
            base = base[:-len(suffix)]
    want: list[str] = []
    for w in (_basename(str(result.get("audio") or "")),
              _basename(recorded),
              base):
        if w and w not in want:
            want.append(w)
    title = str(result.get("title") or "").strip()
    artist = str(result.get("artist") or "").strip()
    query = (q or "").strip()[:120]
    qn = _fold(query)
    t0 = time.perf_counter()
    idx = _audio_index()
    hits: dict[str, dict] = {}

    def add(rec: dict, score: float, kind: str) -> None:
        cur = hits.get(rec["path"])
        if cur is None or score < cur["_score"]:
            hits[rec["path"]] = {**rec, "_score": score, "kind": kind}

    auto_title = False
    want_names = {_fold(w) for w in want}
    want_stems = {_fold(_stem_of(w)) for w in want}
    if qn:
        for rec in idx["all"]:
            name = _fold(rec["name"])
            if qn not in name:
                continue
            stem = _fold(os.path.splitext(rec["name"])[0])
            # 关键词搜索也优先转写时记下的那个文件，别让同名副本/翻唱排前面
            score = -1 if name in want_names else 0 if stem in want_stems \
                else 2 if (name.startswith(qn) or stem == qn) else 3
            if artist and _fold(artist) in name:
                score -= 0.5
            kind = "name" if name in want_names else "stem" if stem in want_stems else "keyword"
            add(rec, score, kind)
    else:
        for w in want:
            for rec in idx["by_name"].get(_fold(w), []):
                add(rec, 0, "name")
        for w in want:
            stem = _stem_of(w)
            for rec in idx["by_stem"].get(_fold(stem), []):
                add(rec, 1, "stem")
        if not hits and title:
            # 连同名文件都没有：退回按歌名找，标成「按歌名」让人自己核对
            auto_title = True
            tq = _fold(title)
            for rec in idx["all"]:
                name = _fold(rec["name"])
                if tq and tq in name:
                    score = 2 if name.startswith(tq) else 3
                    if artist and _fold(artist) in name:
                        score -= 0.5
                    add(rec, score, "title")

    items = []
    for rec in hits.values():
        is_recorded = _same_file(rec["path"], recorded)
        score = rec["_score"] - (10 if is_recorded else 0)
        items.append({
            "path": rec["path"],
            "name": rec["name"],
            "dir": os.path.dirname(rec["path"]),
            "size": rec["size"],
            "mtime": rec["mtime"],
            "kind": rec["kind"],
            "exact": rec["kind"] in ("name", "stem"),
            "recorded": is_recorded,
            "copy": _inside(rec["path"], ROOT),
            "_rank": score,
        })
    items.sort(key=lambda x: (x["_rank"], -x["mtime"], x["path"]))
    truncated = len(items) > 30
    items = items[:30]
    for it in items:
        it.pop("_rank", None)
    return {
        "song": song_name,
        "want": want,
        "title": title,
        "artist": artist,
        "q": query,
        "autoTitle": auto_title,
        "recorded": recorded,
        "candidates": items,
        "truncated": truncated,
        "roots": idx["roots"],
        "indexed": idx["count"],
        "indexMs": idx["buildMs"],
        "tookMs": round((time.perf_counter() - t0) * 1000),
    }


SERVER = None  # __main__ 里赋值；重启时先关掉监听口再把新进程接上


def _restart_self() -> None:
    """换进程：POSIX 用 execv 原地换；Windows 另起一个进程跑新进程。

    不能在请求线程里直接换：响应还没发完套接字就被换掉了。
    Windows 上不能 os.execv/Popen 后直接退出——从双击的 .cmd 启动时，
    旧进程一退控制台就关，挂在同一个控制台上的子进程会被一起杀掉。
    （由桌面壳启动时没有控制台，改用 CREATE_NO_WINDOW，避免闪出黑框。）
    """
    time.sleep(0.4)
    argv = [sys.executable, str(HERE / "server.py")] + sys.argv[1:]
    if not IS_WIN:
        try:
            if SERVER is not None:
                SERVER.server_close()  # 先放掉端口，execv 后同一个进程接着绑
        except Exception:
            pass
        os.execv(sys.executable, argv)
        return
    # Windows：先拉新进程、再放端口——顺序反过来一旦 Popen 失败，老进程已经放掉端口，
    # 只会留下一个谁也连不上的空端口。新进程在 SHEET2JP_RESTARTED 下会重试 10s 等端口。
    # 新进程拿新控制台：它的 stdout 若跟着父进程的控制台走，父进程一退输出就没了。
    # 直接以追加方式打开 server.log 交给它，重启前后的日志才连得上、出错也留得下。
    log = None
    try:
        RESTART_LOG.parent.mkdir(parents=True, exist_ok=True)
        log = open(RESTART_LOG, "a", encoding="utf-8", buffering=1)
    except OSError as e:
        # 启动脚本用 `>> server.log` 常驻持有该文件，这里多半打不开；
        # 那就让新进程沿用父进程的标准输出句柄，日志照样进同一个 server.log。
        print(f"[restart] server.log 另开失败（{e}），新进程沿用现有输出句柄",
              flush=True)
    try:
        # 桌面壳没有控制台可继承，且浏览器启动器那种新控制台会在桌面上闪出
        # 一个黑框；壳会通过 JIANPU_DESKTOP_SHELL=1 声明身份，改用无窗口启动。
        if (os.environ.get("JIANPU_DESKTOP_SHELL") or "").strip() == "1" and hasattr(subprocess, "CREATE_NO_WINDOW"):
            creationflags = subprocess.CREATE_NO_WINDOW
        else:
            creationflags = subprocess.CREATE_NEW_CONSOLE
        subprocess.Popen(argv, cwd=str(HERE), stdin=subprocess.DEVNULL,
                         stdout=log, stderr=subprocess.STDOUT if log else None,
                         env=dict(os.environ, SHEET2JP_RESTARTED="1"),
                         creationflags=creationflags)
    except OSError as e:
        # 拉不起来就别退：老进程继续服务，比留一个空端口好
        print(f"[restart] 拉起失败，保留当前进程：{type(e).__name__}: {e}",
              flush=True)
        return
    print("[restart] 新进程已拉起，退出老进程", flush=True)
    # 不在这里 server_close()：主线程的 serve_forever 正卡在 select 上，
    # 关套接字会让它抛 WinError 10038 抢着进解释器收尾，daemon 线程被半路掐掉。
    # os._exit 直接终止进程，句柄一关端口自然放开。
    os._exit(0)


class ScoreServer(ThreadingHTTPServer):
    """只监听 127.0.0.1 的页面服务。

    Windows 上 `ThreadingHTTPServer` 默认 `allow_reuse_address = True`（SO_REUSEADDR），
    第二个实例能绑上同一个端口：先来的照旧收流量，后来的也能收，两个进程的队列/设置/日志
    互相打脸，启动脚本「已在跑就只开浏览器」的判断也跟着失效。这里在 Windows 关掉复用，
    第二个实例绑定会直接报「地址已在使用」（WinError 10048）。POSIX 保持可复用，
    TIME_WAIT 之后才能立刻重启。
    """

    allow_reuse_address = not IS_WIN


def _open_server():
    """建监听口；重启接手的进程给 10 秒等旧进程松开端口"""
    deadline = time.time() + 10 if os.environ.get("SHEET2JP_RESTARTED") else 0
    while True:
        try:
            return ScoreServer(("127.0.0.1", PORT), Handler)
        except OSError:
            if time.time() >= deadline:
                raise
            time.sleep(0.3)


UPLOAD_MAX_BYTES = 500 * 1024 * 1024  # 单个上传音频原始字节上限（与导出聚合上限同量级），防磁盘耗尽


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # 安静些
        pass

    def _send(self, code: int, body: bytes, ctype: str, extra: dict | None = None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Referrer-Policy", "no-referrer")  # 纵深：URL/参数不外泄到 Referer
        # 无破坏浏览器纵深：禁止 MIME 嗅探；X-Frame-Options 兼容旧浏览器的嵌入/点击劫持防护。
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        # CSP 按响应类型单一策略（不发重复/冲突的 CSP 头）：
        # - 独立 SVG 文档（/media 内联谱面 score.svg 等）：默认禁所有资源与脚本、仅放行内联样式、
        #   sandbox 禁脚本与同源权限——直接顶层导航到不可信 SVG 时其中脚本不执行。<img> 解码与
        #   页面内联 <svg> 不受影响（SVG-as-image 本就脚本隔离；内联谱面是文档内标记，不走此响应）。
        # - 普通 HTML/JSON/音频/其他媒体：只限制被同源嵌入（frame-ancestors），不限制内联脚本，
        #   避免严格 script-src/nonce 让现有单文件前端白屏（严格页面 CSP 是独立专项）。
        if ctype.split(";", 1)[0].strip().lower() == "image/svg+xml":
            csp = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        else:
            csp = "frame-ancestors 'self'"
        self.send_header("Content-Security-Policy", csp)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code: int = 200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8")

    def _check_host(self) -> bool:
        # 严格 Host 门禁（DNS-rebinding / 异常 authority / userinfo 绕过）。
        # 明确策略：浏览器与 start 脚本都以 http://127.0.0.1:PORT 或 localhost:PORT 访问，
        # Host 必须是回环 host:PORT 且恰好一个；HTTP/1.1 缺失/重复 Host、含 userinfo(@)/逗号/空白/控制符、
        # authority 夹带路径/query、主机非精确回环、或端口不是本服务 PORT，一律 400 fail-closed。
        hosts = self.headers.get_all("Host") or []
        raw = (self.headers.get("Host") or "").strip()
        bad = (len(hosts) != 1 or not raw or "@" in raw or "," in raw
               or any(c.isspace() for c in raw) or any(ord(c) < 32 for c in raw))
        hn = None
        if not bad:
            try:
                p = urlparse("//" + raw)
                hn = (p.hostname or "").lower().rstrip(".")
                if (p.username or p.password or p.port != PORT
                        or p.path or p.query or p.fragment):
                    bad = True
            except Exception:
                bad = True
        if not bad and hn in ("127.0.0.1", "localhost", "::1"):
            return True
        self._json({"error": "非法的 Host 头：仅允许本机回环访问"}, 400)
        return False

    def _origin_allowed(self) -> bool:
        # 写操作 CSRF/跨站门禁（CORS 与 Content-Type 不是 CSRF 防护，由服务端主动严格校验来源）。
        # Origin 是来源标识：浏览器同源前端 POST 必带 http://127.0.0.1:PORT 或 localhost:PORT；
        # Origin 缺失时才用同源 Referer 兜底（Referer 是页面 URL，允许路径，但同样拒 userinfo/错源/错端口）。
        # 两者都缺失的写请求不再无条件放行：本机非浏览器脚本如需 POST，显式带同源 loopback Origin
        # （浏览器跨站网页无法把 Origin 伪造成回环源——Origin 是 forbidden 头，跨站由浏览器设为攻击者源）。
        origins = self.headers.get_all("Origin") or []
        referers = self.headers.get_all("Referer") or []
        if len(origins) > 1 or len(referers) > 1:
            self._json({"error": "重复的来源头"}, 403)
            return False

        def ref_ok(v: str, *, allow_path: bool) -> bool:
            v = (v or "").strip()
            if not v or "@" in v or "," in v or any(c.isspace() for c in v) or any(ord(c) < 32 for c in v):
                return False
            try:
                p = urlparse(v)
            except Exception:
                return False
            if p.username or p.password:
                return False
            if (p.scheme or "").lower() != "http":
                return False
            if (p.hostname or "").lower().rstrip(".") not in ("127.0.0.1", "localhost", "::1"):
                return False
            if p.port != PORT:
                return False
            if not allow_path and (p.path != "" or p.query or p.fragment):
                return False
            return True

        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            if origin.lower() == "null" or not ref_ok(origin, allow_path=False):
                self._json({"error": "跨站/来源校验失败"}, 403)
                return False
            return True
        referer = (self.headers.get("Referer") or "").strip()
        if referer:
            if not ref_ok(referer, allow_path=True):
                self._json({"error": "跨站/来源校验失败"}, 403)
                return False
            return True
        self._json({"error": "写请求缺少可信来源；本机脚本请带同源 Origin 头"}, 403)
        return False

    def _serve_next(self, path: str):
        # 新版只读前端：只从 static/next 读取，不允许目录穿越；缺失时明确 404。
        if path in ("/next", "/next/"):
            f = NEXT_STATIC / "index.html"
            if not f.is_file():
                self._json({"error": "新版前端尚未构建；请在 score-browser/frontend 执行 npm run build"}, 404)
                return
            self._send(200, f.read_bytes(), "text/html; charset=utf-8",
                       {"Cache-Control": "no-store"})
            return
        rel = path[len("/next/"):]
        if not rel or "\\" in rel or "\x00" in rel or any(
                seg in ("", ".", "..") for seg in rel.split("/")):
            self._json({"error": "未找到页面资源"}, 404)
            return
        try:
            f = (NEXT_STATIC / rel).resolve()
            f.relative_to(NEXT_STATIC.resolve())
        except (OSError, ValueError):
            self._json({"error": "未找到页面资源"}, 404)
            return
        ctype = NEXT_MIME.get(f.suffix.lower())
        if not f.is_file() or ctype is None:
            self._json({"error": "未找到页面资源"}, 404)
            return
        cache = "public, max-age=31536000, immutable" if rel.startswith("assets/") else "no-store"
        self._send(200, f.read_bytes(), ctype, {"Cache-Control": cache})

    def do_GET(self):
        u = urlparse(self.path)
        path = unquote(u.path)
        if not self._check_host():
            return

        if path == "/next" or path.startswith("/next/"):
            self._serve_next(path)
            return
        if path in ("/", "/index.html"):
            # 默认使用新版工作台；保留旧地址的查询参数（歌曲 / 谱组 / 视图可直接带过去）
            loc = "/next/" + (("?" + u.query) if u.query else "")
            self._send(302, b"", "text/plain; charset=utf-8",
                       {"Location": loc, "Cache-Control": "no-store"})
            return
        if path in ("/legacy", "/legacy/", "/legacy/index.html"):
            # 旧界面仍保留独立入口；页面是单文件（CSS / JS 全内联），同样禁止缓存
            f = STATIC / "index.html"
            if not f.is_file():
                self._json({"error": "旧界面文件不存在"}, 404)
                return
            self._send(200, f.read_bytes(), "text/html; charset=utf-8",
                       {"Cache-Control": "no-store"})
            return
        if path == "/abcjs-basic-min.js":
            if not ABCJS.is_file():
                self._json({"error": "abcjs 未找到"}, 404)
                return
            self._send(200, ABCJS.read_bytes(), "text/javascript; charset=utf-8")
            return
        if path == "/api/ping":
            # 启动脚本用它确认「这个端口上的东西到底是不是本服务」：`.port` 只记端口，
            # 端口可能是别的程序（或被旧版本）占着，光看 HTTP 200 分辨不出来。
            # 只回身份信息，不碰曲库、不读设置，开销可以忽略。
            self._json({"app": "jianpu-craft", "pid": os.getpid(), "port": PORT,
                        "root": str(ROOT), "here": str(HERE)})
            return
        if path == "/api/songs":
            qs = parse_qs(u.query)
            force = (qs.get("force") or [""])[0].lower() in ("1", "true", "yes")
            songs = songs_index(force=force)
            self._json({"root": str(ROOT), "songs": songs, "board": load_board(),
                        "features": ["restart", "lyrics-scan", "audio-scan", "audio-song", "kana", "kana-off", "board", "lyric-lines", "lyric-fix", "open-lrc", "settings", "chords", "genres", "import-jp", "download", "export-batch", "recut"]})
            return
        if path == "/api/settings":
            self._json(settings_view())
            return
        if path == "/api/audio-scan":
            self._json(audio_scan_status())
            return
        if path == "/api/lyric-lines":
            # 词行面板的数据：这一组对应的 .lrc 逐行清单 + 已存的词行状态
            grp = group_of(parse_qs(u.query).get("path", [""])[0])
            if not grp:
                self._json({"error": "只允许读产物根下某一组谱面的词行清单"}, 403)
                return
            self._json(lyric_rows(grp))
            return
        if path == "/api/song":
            name = parse_qs(u.query).get("name", [""])[0]
            info = song_detail(name)
            self._json(info, 404) if info is None else self._json(info)
            return
        if path == "/api/download-list":
            # 下载菜单只列服务端盘上真实存在的产物（PDF 不在 /api/song 的 pages 里）
            qs = parse_qs(u.query)
            data = download_items(qs.get("name", [""])[0], qs.get("group", [""])[0])
            if data is None:
                self._json({"error": "只能列产物根下某一组谱面"}, 403)
            else:
                self._json(data)
            return
        if path == "/download":
            self._download(u.query)
            return
        if path == "/api/picked-roots":
            # 设置页「本机授权」列表：只读。granted 是进程内存里的 4 小时授权（重启即清），
            # fixed 是落盘的固定授权（allowed_roots.txt，跨重启有效），由唯一写入口
            # POST /api/pick-native 的 op=pin_root / unpin_root 维护。
            self._json({"granted": picked_grants(), "ttl": int(_PICKED_TTL),
                        "fixed": fixed_roots_view(), "fixedFile": str(FIXED_ROOTS_FILE),
                        "fixedState": fixed_roots_status(),
                        "available": bool(_native_pick_available())})
            return
        if path == "/api/songfile":
            # 只读：给「网格自检」提示展开 beat.lab / downbeat.lab / events.tsv 的行上下文。
            # 只认白名单里的文件名，歌名不许带路径分隔符，杜绝穿越到曲目目录之外
            qs = parse_qs(u.query)
            name = qs.get("name", [""])[0]
            fname = qs.get("file", [""])[0]
            if fname not in SONGFILE_ALLOW:
                self._json({"error": "不支持读取该文件"}, 400)
                return
            if not name or name in (".", "..") or "/" in name or "\\" in name:
                self._json({"error": "歌名不合法"}, 400)
                return
            full = ROOT / name / fname
            if not full.is_file():
                self._json({"error": "文件不存在"}, 404)
                return
            if not _inside(str(full), ROOT):
                self._json({"error": "文件不合法"}, 400)
                return
            self._json({"file": fname,
                        "text": full.read_text(encoding="utf-8", errors="replace")})
            return
        if path == "/api/find-audio":
            # 按转写时记下的文件名/歌名找原曲候选（只读；选定后仍走 /api/audio-source 保存）
            qs = parse_qs(u.query)
            q = qs.get("q", [""])[0]
            if len(q) > 120:
                self._json({"error": "搜索词太长（最多 120 字）"}, 400)
                return
            info = find_audio(qs.get("song", [""])[0], q)
            self._json(info, 404) if info is None else self._json(info)
            return
        if path == "/api/browse":
            # 服务端目录浏览（只读，仅目录名与白名单文件——选音频 / 选简谱脚本用）。
            # ext=jp,jpfun 时只列这两种脚本；不给 ext 仍是原来的音频模式。
            # Windows 支持 "@@drives" 虚拟层（列出所有盘符），盘根的上一级指向它；
            # 缺省起点：Linux 是音乐盘，Windows 直接给盘符列表（音乐常在非 C 盘）
            bq = parse_qs(u.query)
            raw = bq.get("path", [None])[0]
            want = bq.get("ext", [""])[0]
            if want:
                exts = {"." + x.strip().lower().lstrip(".")
                        for x in want.split(",") if x.strip()}
                exts &= AUDIO_EXT | SCORE_SCRIPT_EXT
                if not exts:
                    self._json({"error": "ext 只支持音频扩展名 / jp / jpfun"}, 400)
                    return
            else:
                exts = AUDIO_EXT
            if IS_WIN and (raw == "@@drives" or not raw):
                drives = [str(Path(L + ":/")) for L in string.ascii_uppercase
                          if Path(L + ":/").exists()]
                self._json({"path": "此电脑（选择盘符）", "parent": None,
                            "dirs": drives, "files": [], "raw": True, "exts": sorted(exts)})
                return
            default_root = Path.home() / "Music" if not IS_WIN else Path.home()
            if not default_root.is_dir():
                default_root = Path.home()
            target = Path(raw if raw else str(default_root))
            # 3C：浏览只读导航也只允许静态配置根 / 服务端持有的显式 Grant 根内（realpath containment）。
            # 显式 Grant 走 selection_check：nonce 经自定义请求头 X-Select-Nonce 传入（不走 query/URL，
            # 避免日志 / 历史 / Referer 泄露），session 是进程级服务端身份（不从 HTTP 读），
            # 只验证 read_dir 与目标目录；roots/files 只在服务端 Grant 记录里，不接受浏览器自报。
            allowed = is_path_allowed(target, use_audio_sources=False)
            if not allowed:
                nonce = (self.headers.get("X-Select-Nonce") or "").strip()
                if nonce:
                    allowed = selection_check(nonce, _SEL_SERVER_SESSION, str(target),
                                              "read_dir", consume=False)[0]
            if not allowed:
                # 本机对话框里选过的音频所在目录：用户亲手选过，TTL 内可直接翻
                allowed = picked_allowed(target)
            if not allowed:
                self._json({"error": "路径不在授权范围内。" + ALLOWED_ROOTS_HINT}, 403)
                return
            selected = None
            if target.is_file():
                # 路径栏允许直接指到某个文件：列它所在的目录，并把这个文件标为已选
                if target.suffix.lower() not in exts:
                    self._json({"error": "不是可选择的文件"}, 404)
                    return
                selected, target = str(target), target.parent
            if not target.is_dir():
                self._json({"error": "目录不存在"}, 404)
                return
            try:
                entries = list(target.iterdir())
            except Exception as e:
                self._json({"error": str(e)}, 403)
                return
            dirs = sorted((p.name for p in entries
                           if p.is_dir() and not p.name.startswith(".")
                           and p.name not in _SEARCH_SKIP_DIRS), key=str.lower)
            files = sorted((p.name for p in entries
                            if p.is_file() and p.suffix.lower() in exts), key=str.lower)
            # 盘根的上一级 → 盘符列表
            parent = "@@drives" if (IS_WIN and target.parent == target) \
                else (str(target.parent) if target.parent != target else None)
            self._json({"path": str(target), "parent": parent,
                        "dirs": dirs, "files": files, "file": selected,
                        "exts": sorted(exts)})
            return
        if path == "/api/transcribe/status":
            self._json(job_status())
            return
        if path == "/api/transcribe/monitor":
            self._json(MONITOR.snapshot())
            return
        if path == "/monitor.html":
            f = STATIC / "monitor.html"
            self._send(200, f.read_bytes(), "text/html; charset=utf-8",
                       {"Cache-Control": "no-store"})
            return
        if path == "/preview":
            # 文件浏览器里的试听：按查询参数送音频（扩展名白名单，限本机工具用）
            raw_f = parse_qs(u.query).get("path", [""])[0]
            f = Path(raw_f) if raw_f else None
            # 授权先于存在性：未授权路径无论文件是否存在都回 403，不借 403/404 差异枚举文件。
            if f is not None and not is_path_allowed(f) and not picked_allowed(f):
                self._json({"error": "无权访问该音频路径。" + ALLOWED_ROOTS_HINT}, 403)
                return
            if f is None or not f.is_file() or f.suffix.lower() not in AUDIO_EXT:
                self._json({"error": "音频文件不存在"}, 404)
                return
            ctype = "audio/mpeg" if f.suffix.lower() == ".mp3" else "audio/wav"
            data = f.read_bytes()
            rng = self.headers.get("Range")
            if rng:
                m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
                if m:
                    start = int(m.group(1) or 0)
                    end = int(m.group(2)) if m.group(2) else len(data) - 1
                    end = min(end, len(data) - 1)
                    self._send(206, data[start:end + 1], ctype, {
                        "Content-Range": f"bytes {start}-{end}/{len(data)}",
                        "Accept-Ranges": "bytes",
                    })
                    return
            self._send(200, data, ctype, {"Accept-Ranges": "bytes"})
            return
        if path.startswith("/media-source/"):
            # 播放某首歌记录的源音频（只在 audio_sources.json 白名单内取文件）
            song = path[len("/media-source/"):]
            src = audio_source_of(load_audio_sources(), song)
            full = Path(src) if src else None
            # 授权先于存在性：登记了但越权的路径统一 403，不借 403/404 差异枚举；full=None 是未登记音源，无路径可判，走 404。
            if full is not None and not is_path_allowed(full):
                self._json({"error": "无权访问该音源"}, 403)
                return
            if (not full or not full.is_file() or full.suffix.lower() not in AUDIO_EXT):
                self._json({"error": "原曲未记录或文件不存在"}, 404)
                return
            ctype = "audio/mpeg" if full.suffix.lower() == ".mp3" else "audio/wav"
            data = full.read_bytes()
            rng = self.headers.get("Range")
            if rng:
                m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
                if m:
                    start = int(m.group(1) or 0)
                    end = int(m.group(2)) if m.group(2) else len(data) - 1
                    end = min(end, len(data) - 1)
                    self._send(206, data[start:end + 1], ctype, {
                        "Content-Range": f"bytes {start}-{end}/{len(data)}",
                        "Accept-Ranges": "bytes",
                    })
                    return
            self._send(200, data, ctype, {"Accept-Ranges": "bytes"})
            return
        if path.startswith("/media/"):
            self._media(path[len("/media/"):])
            return
        if path.startswith("/sf/"):
            self._soundfont(path[len("/sf/"):])
            return
        self._json({"error": "not found"}, 404)

    # ---- POST：在线编辑（jpFun 编译 + 保存）----
    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

    def do_POST(self):
        u = urlparse(self.path)
        try:
            if not self._check_host():
                return
            if not self._origin_allowed():
                return
            if u.path == "/api/restart":
                with _Q_LOCK:
                    active = [j for j in JOBS if j["status"] in ("running", "queued")]
                with _A_SCAN_LOCK:
                    audio_running = _a_scan["running"]
                if active or audio_running:
                    what = (f"还有 {len(active)} 个转写任务在跑" if active
                            else "音频裁判还在跑")
                    self._json({"ok": False,
                                "error": f"{what}，先等它结束再重启"}, 409)
                    return
                self._json({"ok": True, "pid": os.getpid()})
                print("[restart] restarting score-browser ...", flush=True)
                threading.Thread(target=_restart_self, daemon=True).start()
                return
            if u.path == "/api/upload":
                # 拖放上传：原始字节流 → 产物根 .uploads/（文件名取自 header）
                name = Path(unquote(self.headers.get("X-Filename", "upload.mp3"))).name
                if Path(name).suffix.lower() not in AUDIO_EXT:
                    self._json({"error": f"不是支持的音频格式：{name}"}, 400)
                    return
                # Content-Length 严格校验：恰好一个、非空十进制正整数、不超上限。
                cls = self.headers.get_all("Content-Length") or []
                if len(cls) != 1:
                    self.close_connection = True
                    self._json({"error": "Content-Length 缺失或重复"}, 400)
                    return
                cl_raw = (cls[0] or "").strip()
                if not cl_raw.isdigit():  # 空 / 负数 / 非数字；isdigit 不含 '-'，故负数也拒
                    self.close_connection = True
                    self._json({"error": "非法的 Content-Length"}, 400)
                    return
                n = int(cl_raw)
                if n <= 0:  # 空音频不是有效的转写输入，明确拒绝 0 字节上传
                    self.close_connection = True
                    self._json({"error": "空上传不被接受"}, 400)
                    return
                if n > UPLOAD_MAX_BYTES:
                    # 不读 body、不占盘；响应后关闭连接（默认 HTTP/1.0 不复用），未读请求体不污染下一请求。
                    self.close_connection = True
                    self._json({"error": f"上传文件过大（上限 {UPLOAD_MAX_BYTES // (1024 * 1024)}MB）"}, 413)
                    return
                updir = ROOT / ".uploads"
                updir.mkdir(exist_ok=True)
                dest = updir / name
                remaining = n
                completed = False
                try:
                    with open(dest, "wb") as fh:
                        while remaining > 0:
                            chunk = self.rfile.read(min(1 << 20, remaining))
                            if not chunk:
                                break  # 客户端提前断开 / 提前 EOF：remaining 未归零
                            fh.write(chunk)
                            remaining -= len(chunk)
                    completed = (remaining == 0)
                except OSError:  # 读 socket / 写盘（含磁盘满、连接重置）失败
                    completed = False
                if not completed:
                    # 残缺 / 写盘异常：删除半成品，绝不当成功路径返回；关连接，错误尽力回给客户端。
                    try:
                        dest.unlink()
                    except OSError:
                        pass
                    self.close_connection = True
                    try:
                        self._json({"error": "上传不完整或中断，已丢弃残文件"}, 400)
                    except OSError:
                        pass  # 客户端已断开，响应写不回也无需再处理
                    return
                self._json({"ok": True, "path": str(dest)})
                return
            clen = int(self.headers.get("Content-Length") or 0)
            ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            if clen > 0 and ctype != "application/json":
                # 跨站简单请求（text/plain、form-urlencoded、multipart）是 CSRF 常见载体；
                # Origin/Referer 门禁已先挡跨站浏览器，这里再在 JSON 解析前纵深拒绝，不消费 body。
                # 空 body（clen=0，如 lyrics-scan/audio-scan 触发）与 restart/upload 特殊分支（前面已 return）不受影响。
                self._json({"error": "仅接受 application/json 请求"}, 415)
                return
            body = self._body()
            if u.path == "/api/import-jp":
                if isinstance(body, dict):  # nonce 统一走请求头，不从 body/URL 读
                    body["_nonce"] = (self.headers.get("X-Select-Nonce") or "").strip()
                self._json(import_jp_apply(body if isinstance(body, dict) else {}))
                return
            if u.path == "/api/import-jp-text":
                # 粘贴导入：文本随请求体进来，不碰来源路径/授权，落点固定是产物根下的新谱组
                self._json(import_jp_text_apply(body if isinstance(body, dict) else {}))
                return
            if u.path == "/api/export-batch":
                # 首页多选批量导出：一个跨歌 zip（临时文件流式回传）。export_batch 复用
                # download_items 做白名单/containment/枚举；可预期错误按 ExportBatchError.code 回 JSON。
                if not isinstance(body, dict):
                    self._json({"error": "songs 必须是非空歌名数组"}, 400)
                    return
                songs = body.get("songs")
                if (not isinstance(songs, list) or not songs
                        or not all(isinstance(x, str) and x.strip() for x in songs)):
                    self._json({"error": "songs 必须是非空歌名数组"}, 400)
                    return
                tmp_path = None
                headers_sent = False
                try:
                    tmp_path, dl_name, _fc, _tb, _sk = export_batch(songs)
                    size = os.path.getsize(tmp_path)
                    self._download_headers(dl_name, "application/zip", size)
                    headers_sent = True
                    with open(tmp_path, "rb") as f:
                        shutil.copyfileobj(f, self.wfile)
                except ExportBatchError as e:
                    # 400/409/413 都在创建 zip 之前 raise，响应头尚未发出，可正常回 JSON
                    if not headers_sent:
                        self._json({"error": str(e)}, e.code)
                except (BrokenPipeError, ConnectionResetError):
                    pass  # 浏览器取消下载 / 关掉页面
                except Exception as e:
                    # 流式中途出错时响应头已发，不能再回 JSON（会破坏响应）；未发头则回 500
                    if not headers_sent:
                        self._json({"error": f"批量导出失败：{type(e).__name__}: {e}"[:500]}, 500)
                finally:
                    if tmp_path:
                        try:
                            os.unlink(tmp_path)
                        except OSError:
                            pass
                return
            if u.path == "/api/settings":
                # probe 只读（真的叠一次环境验 CUDA），其余 op 交给 settings_apply 落盘
                op = str(body.get("op") or "save")
                if op == "probe":
                    self._json(settings_probe())
                elif op == "probe-refined":
                    self._json(settings_probe_refined())
                elif op == "probe-piano2jp":
                    self._json(settings_probe_piano2jp())
                else:
                    self._json(settings_apply(body))
                return
            if u.path == "/api/board":
                # 工作区看板（状态 + 自建歌单）：只有显式动过的歌才写进 .board.json
                self._json(board_apply(body))
                return
            if u.path == "/api/compile":
                # lyrics=auto：服务器按曲名解析 .lrc / downbeat.lab，浏览器只传曲名不传路径
                # chords=off|lab：和弦同样按曲名解析 chord.lab / key.lab，只改这次编译的副本
                args = [node_bin(), str(HERE / "compile.mjs")]
                # 网页端手动八度偏移（预览用，不改 textarea 脚本）
                oct_arg = str(body.get("octave") or "0").strip()
                if re.fullmatch(r"-?[0-9]{1,2}", oct_arg) and oct_arg != "0":
                    args += ["--octave", oct_arg]
                # 编辑器预览的「分页」开关：false 输出连续长页，true 输出 A4 分页（也会统一覆盖已有 @page 的预览高度）
                if isinstance(body.get("paginate"), bool):
                    args.append("--paginate" if body.get("paginate") else "--no-pagination")
                song_name = str(body.get("song") or "")
                lyric_args, lyric_note = lyric_flags(song_name, body)
                # key_flags 先算：chord_flags 拿到同一份 taken，就不会重复传 --key-lab/--downbeat
                key_args = key_flags(song_name, lyric_args)
                args += lyric_args + key_args + chord_flags(song_name, body, lyric_args + key_args)
                r = subprocess.run(
                    args, cwd=SHEET2JP,
                    input=_node_stdin(body.get("source", "")), capture_output=True, timeout=120,
                )
                out = _node_text(r.stdout).strip()
                data = json.loads(out) if out else {
                    "error": (_node_text(r.stderr).strip() or "node 无输出")[:500]}
                if lyric_note and isinstance(data, dict):
                    data["lyrics"] = {"ok": False, "reason": lyric_note}
                self._json(data)
                return
            if u.path == "/api/octave-range":
                # 文本选区八度：只改编辑区草稿的一段音符，不编译、不写盘。
                try:
                    shift = int(body.get("shift"))
                    start = int(body.get("start"))
                    end = int(body.get("end"))
                except (TypeError, ValueError):
                    self._json({"error": "shift / start / end 要是整数"}, 400)
                    return
                if shift not in (-2, -1, 1, 2):
                    self._json({"error": "八度偏移只接受 ±1 / ±2"}, 400)
                    return
                payload = json.dumps({
                    "source": str(body.get("source") or ""),
                    "start": start,
                    "end": end,
                    "shift": shift,
                }, ensure_ascii=False).encode("utf-8")
                r = subprocess.run(
                    [node_bin(), str(HERE / "octave-shift.mjs")], cwd=SHEET2JP,
                    input=payload, capture_output=True, timeout=60,
                )
                out = _node_text(r.stdout).strip()
                if out:
                    try:
                        self._json(json.loads(out))
                        return
                    except json.JSONDecodeError:
                        pass
                self._json({"error": (_node_text(r.stderr).strip() or "选区移八度无输出")[:500]}, 500)
                return
            if u.path == "/api/portable":
                # 「可粘贴脚本」：把标注短名（@chord/@sec/@mod/@ruby）逐字翻回内置 @text 写法，
                # jpFun 在线编辑器只带内置函数表，短名会被当成 @up 的非法子节点。
                # 不配词、不编译、不落盘——两种写法渲染逐字节相同，这份只用来搬运。
                r = subprocess.run(
                    [node_bin(), str(HERE / "compile.mjs"), "--portable"], cwd=SHEET2JP,
                    input=_node_stdin(body.get("source", "")), capture_output=True, timeout=60,
                )
                out = _node_text(r.stdout).strip()
                self._json(json.loads(out) if out else {
                    "error": (_node_text(r.stderr).strip() or "node 无输出")[:500]})
                return
            if u.path == "/api/staff":
                # 只要五线谱（ABC 文本）：比 /api/compile 少渲染整页简谱，切标签页时用
                # 五线谱也要带上唱词：配词那步照 /api/compile 同一套文件，字按音位置贴进 `w:` 行
                args = [node_bin(), str(HERE / "compile.mjs"), "--staff"]
                oct_arg = str(body.get("octave") or "0").strip()
                if re.fullmatch(r"-?[0-9]{1,2}", oct_arg) and oct_arg != "0":
                    args += ["--octave", oct_arg]
                song = str(body.get("song") or "")
                lyric_args, _ = lyric_flags(song, body)
                key_args = key_flags(song, lyric_args)
                # 五线谱的和弦走同一条判据：fromjp 把 @chord 认进 ev.chords，ABC 才写得出 ["Am"]
                r = subprocess.run(
                    args + lyric_args + key_args + chord_flags(song, body, lyric_args + key_args),
                    cwd=SHEET2JP,
                    input=_node_stdin(body.get("source", "")), capture_output=True, timeout=120,
                )
                out = _node_text(r.stdout).strip()
                self._json(json.loads(out) if out else
                           {"error": (_node_text(r.stderr).strip() or "node 无输出")[:500]})
                return
            if u.path == "/api/transcribe":
                # 加入转写队列（同时只跑一个，其余按序排队）
                audio = Path(body.get("audio", ""))
                if not audio.is_file():
                    self._json({"error": f"音频文件不存在：{audio}"}, 400)
                    return
                if body.get("piano2hands"):
                    cfg, err = piano2hands_config()
                    if not cfg:
                        self._json({"error": err}, 400)
                        return
                    out_dir = ROOT / _safe_stem(audio.stem)
                    jid = _enqueue({
                        "audio": str(audio), "kind": "piano2hands",
                        "argv": _piano2hands_argv(str(audio), out_dir, cfg),
                        "flags": [], "status": "queued", "out": str(out_dir),
                    })
                    self._json({"ok": True, "id": jid,
                                "queued": sum(1 for j in JOBS if j["status"] == "queued")})
                    return
                flags = []
                # 五线谱不再单独生成谱组（预览里实时切换）；旧前端若还传 staff 也忽略
                # 启动器默认也是「只留主旋律」，所以取消勾选必须显式传 --chords，
                # 否则两边默认叠加，网页上勾不勾都不出和弦
                if body.get("melodyOnly", True):
                    flags.append("--melody-only")
                else:
                    flags.append("--chords")
                if body.get("allVoices"):
                    flags.append("--jianpu-all-voices")
                if body.get("stems"):
                    dev = body.get("stemsDevice") or "auto"
                    if dev in ("auto", "gpu", "cpu"):
                        flags += ["--stems", "--stems-device", dev]
                oct_ = str(body.get("octave") or "auto")
                if oct_ in ("auto", "0", "-1", "1"):
                    flags += ["--jianpu-octave", oct_]
                # 不接受网页/HTTP 传入 --output：输出目录由启动器按产物根/safe_name 决定，
                # 避免任意目录写与 Win 启动器路径/元字符注入（命令行直接跑启动器 --output 不经此路由，仍可用）。
                jid = _enqueue({"audio": str(audio), "flags": flags,
                                "status": "queued", "out": ""})
                self._json({"ok": True, "id": jid,
                            "queued": sum(1 for j in JOBS if j["status"] == "queued")})
                return
            if u.path == "/api/stems":
                # 对已经转写过的歌补跑「分 stem 真双声部」：demucs（可 GPU）+ 两遍 CPU 转写，
                # 产物落成曲库里的新条目「歌名·stem双声部」，原歌目录不动
                song = (ROOT / body.get("song", "")).resolve()
                if ROOT.resolve() not in song.parents or not song.is_dir():
                    self._json({"error": "只允许对产物根下的歌曲操作"}, 403)
                    return
                if IS_WIN:
                    self._json({"error": "分 stem 只接了 Linux（demucs / ROCm 环境在 Linux 侧）"}, 400)
                    return
                dev = body.get("device") or "auto"
                if dev not in ("auto", "gpu", "cpu"):
                    self._json({"error": "device 只支持 auto / gpu / cpu"}, 400)
                    return
                if not STEMS_SH.is_file():
                    self._json({"error": f"找不到驱动脚本：{STEMS_SH}"}, 500)
                    return
                py = STEMS_PY if STEMS_PY.is_file() else Path(sys.executable)
                src = audio_source_of(load_audio_sources(), song.name)
                if not src or not Path(src).is_file():
                    self._json({"error": "这首歌的源音频没记录或已失联，先用「🎵 原曲」定位再补跑"}, 400)
                    return
                jid = _enqueue({"audio": src, "kind": "stems",
                                "argv": [str(py), "-u", str(STEMS_SH), str(song),
                                         "--device", dev, "--audio", src],
                                "flags": [], "status": "queued", "out": ""})
                self._json({"ok": True, "id": jid,
                            "queued": sum(1 for j in JOBS if j["status"] == "queued")})
                return
            if u.path == "/api/pick-native":
                # 原生选择入口：浏览器只能请求打开对话框，不能提供所选路径。
                #   registry_write   —— 给某首歌重新定位源音频（一次性精确文件 Grant）
                #   transcribe_audio —— 选一首歌的音频拿去转写（记进本机选择白名单，供浏览/试听）
                if not isinstance(body, dict):
                    self._json({"error": "请求格式错误"}, 400)
                    return
                op = str(body.get("op") or "")
                if op == "revoke_root":
                    # 撤销只减不增：路径由页面给出也不会扩大权限；不存在就当已撤销
                    self._json({"ok": True, "revoked": picked_revoke(str(body.get("path") or ""))})
                    return
                if op in ("pin_root", "unpin_root"):
                    # 固定 / 取消固定：只把「服务端自己弹框授权过的目录」写进 allowed_roots.txt。
                    # 浏览器传来的路径本身不构成授权——不在本次进程授权表里的目录一律拒绝，
                    # 所以这条通道最多把已有授权变成长期，不可能凭空扩大范围。
                    want = str(body.get("path") or "")
                    if op == "unpin_root":
                        self._json({"ok": True, "unpinned": fixed_remove_root(want)})
                        return
                    target = ""
                    try:
                        cand = os.path.normcase(str(Path(want).expanduser().resolve(strict=False))) if IS_WIN \
                            else str(Path(want).expanduser().resolve(strict=False))
                    except (OSError, ValueError, RuntimeError):
                        self._json({"error": "路径无法解析"}, 400)
                        return
                    now = time.monotonic()
                    with _PICKED_LOCK:
                        _picked_prune(now)
                        for k, (_, is_dir) in _PICKED.items():
                            kk = os.path.normcase(k) if IS_WIN else k
                            if is_dir and kk == cand:
                                target = k
                                break
                    if not target:
                        self._json({"error": "只能固定本机对话框刚授权过的目录："
                                            "先点「选择目录并授权…」再点固定"}, 400)
                        return
                    got = fixed_add_root(target)
                    if not got:
                        self._json({"error": "写入固定授权文件失败（检查磁盘权限）"}, 500)
                        return
                    self._json({"ok": True, "path": got, "file": str(FIXED_ROOTS_FILE)})
                    return
                if op not in ("registry_write", "transcribe_audio", "grant_root"):
                    self._json({"error": "当前仅支持音源文件选择（registry_write）、转写音频选择"
                                        "（transcribe_audio）、目录授权（grant_root）与"
                                        "固定授权（pin_root / unpin_root）"}, 400)
                    return
                song = None
                if op == "registry_write":
                    song = (ROOT / str(body.get("song", ""))).resolve()
                    if ROOT.resolve() not in song.parents or not song.is_dir():
                        self._json({"error": "只允许对产物根下的歌曲操作"}, 403)
                        return
                import native_pick
                if not native_pick.available():
                    # 无桌面 / 无后端：明确失败，根外保持拒绝，不降级成相信浏览器路径。
                    self._json({"error": "当前无可用的本机选择对话框（无交互桌面或缺选择后端）；"
                                        "可把音源放入已授权目录或配置 JP_ALLOWED_ROOTS"}, 503)
                    return
                reg_ver = _audio_registry_version()
                if reg_ver is None and op == "registry_write":
                    self._json({"error": "音源登记表状态不可用，暂不能授权"}, 503)
                    return
                try:
                    outcome = native_pick.pick_dir(title="选择要授权访问的目录（只读，4 小时）") \
                        if op == "grant_root" else native_pick.pick_file(
                            title="选择这首歌的源音频文件" if op == "registry_write"
                            else "选择要转写的音频文件")
                except native_pick.PickerBusy:
                    self._json({"error": "已有选择对话框打开，请先完成或关闭它"}, 409)
                    return
                if outcome.status == "timeout":
                    self._json({"error": outcome.message or "选择对话框超时", "timeout": True}, 504)
                    return
                if outcome.status == "error":
                    self._json({"error": outcome.message or "选择对话框后端失败"}, 502)
                    return
                if outcome.status == "unavailable" or not outcome.ok or not outcome.path:
                    if outcome.status == "unavailable":
                        self._json({"error": "当前无可用的本机选择对话框（无交互桌面或缺选择后端）"}, 503)
                    else:  # 用户主动取消 / 关闭：不签发，也不误报成超时或错误
                        self._json({"ok": False, "cancelled": True})
                    return
                chosen = outcome.path
                if op == "grant_root":
                    # 目录授权：路径来自操作系统对话框，浏览器拿不到也编不出；
                    # 登记后整棵子树在 TTL 内都是只读可浏览（不签发 nonce，不动 JP_ALLOWED_ROOTS）。
                    raw_dir = Path(chosen).expanduser()
                    try:
                        if raw_dir.is_symlink():
                            self._json({"error": "不允许授权符号链接目录，请选真实目录"}, 400)
                            return
                    except OSError:
                        pass
                    root = picked_allow_root(chosen)
                    if not root:
                        self._json({"error": "选择的目录不存在或无法解析"}, 400)
                        return
                    self._json({"ok": True, "path": root, "expiresIn": int(_PICKED_TTL)})
                    return
                # 先在未解析路径上查末分量 symlink（resolve 后 is_symlink 会恒为 False），再 strict 解析。
                raw_sel = Path(chosen).expanduser()
                try:
                    if raw_sel.is_symlink():
                        self._json({"error": "不允许选择符号链接，请选择真实的音频文件"}, 400)
                        return
                    sel = raw_sel.resolve(strict=True)  # 对话框选出的文件应已存在；悬空/不存在抛错
                except (OSError, ValueError, RuntimeError):
                    self._json({"error": "选择的文件不存在或无法解析"}, 400)
                    return
                if not sel.is_file():
                    self._json({"error": "请在对话框里选择一个普通音频文件"}, 400)
                    return
                if op == "transcribe_audio":
                    if sel.suffix.lower() not in AUDIO_EXT:
                        self._json({"error": f"不是可转写的音频：{sel.name}"}, 400)
                        return
                    # 用户亲手选的文件与所在目录：TTL 内可浏览 / 试听 / 入队，不签发 nonce。
                    picked_allow_file(sel)
                    self._json({"ok": True, "path": str(sel)})
                    return
                # 精确文件 Grant：roots 为空、files 仅该文件（不授父目录）；
                # registry_write 强制绑定 平台 + 登记版本 + 具体歌曲目录。
                grant = selection_open(session_id=_SEL_SERVER_SESSION, roots=[], files=[str(sel)],
                                       ops=["registry_write"], platform=sys.platform,
                                       version=reg_ver, song=str(song), ttl=300)
                if grant is None:
                    self._json({"error": "签发选择授权失败"}, 500)
                    return
                # path 仅用于前端回显与随后 audio-source 的同值回传；授权依据是服务端 Grant 的精确文件绑定，
                # 不是浏览器自报路径——audio-source 会用 selection_authorize_import 校验二者必须一致。
                self._json({"ok": True, "nonce": grant["nonce"], "path": str(sel)})
                return
            if u.path == "/api/audio-source":
                # 记录/重定位歌曲的源音频路径（手动）
                song = (ROOT / body.get("song", "")).resolve()
                if ROOT.resolve() not in song.parents or not song.is_dir():
                    self._json({"error": "只允许对产物根下的歌曲操作"}, 403)
                    return
                audio = str(body.get("audio", "")).strip()
                if audio:
                    try:
                        a_real = Path(audio).expanduser().resolve(strict=False)
                    except (OSError, ValueError, RuntimeError):
                        self._json({"error": "音频路径无法解析"}, 400)
                        return
                    # 先授权再判存在性：未授权一律 403，不用 400/404 的差异泄露任意路径是否存在。
                    allowed = is_path_allowed(a_real)  # 静态根 / 已登记音源
                    if not allowed:
                        nonce = (self.headers.get("X-Select-Nonce") or "").strip()
                        reg_ver = _audio_registry_version()  # None 时 helper 拒绝 registry_write
                        allowed = selection_authorize_import(
                            nonce, a_real, platform=sys.platform,
                            version=reg_ver, op="registry_write", song=song) is not None
                    if not allowed:
                        self._json({"error": "音频路径不在授权范围内"}, 403)
                        return
                    if not a_real.is_file():
                        self._json({"error": f"音频文件不存在：{audio}"}, 400)
                        return
                    audio = str(a_real)  # 后续登记与 audio_tags_of 都用同一规范化路径
                m = load_audio_sources()
                set_audio_source(m, song.name, audio)
                try:
                    save_audio_sources(m)
                    _invalidate_audio_index()  # 手动指定的新位置下次也能被搜到
                    # 页面上的曲名/艺人跟着新音源走：趁这次请求把新文件探一下并落缓存
                    if audio:
                        audio_tags_of(audio)
                    self._json({"ok": True})
                except Exception as e:
                    self._json({"error": str(e)}, 500)
                return
            if u.path == "/api/transcribe/cancel":
                # 取消任务：排队中的直接标取消；运行中的杀整个进程组
                jid = int(body.get("id", -1))
                with _Q_LOCK:
                    j = next((x for x in JOBS if x["id"] == jid), None)
                    cancelled = False
                    if j and j["status"] == "queued":
                        j["status"] = "cancelled"
                        cancelled = True
                    elif j and j["status"] == "running":
                        _kill_tree(j["proc"].pid)
                        j["status"] = "cancelled"  # 轮询 _finalize 前先改状态，跳过产物解析
                        j["finished"] = time.time()
                        _save_queue_locked()  # 先落盘：取消后服务器崩了也不能把它当「在跑」接手
                        try:
                            j["proc"].wait(timeout=10)
                        except Exception:
                            pass
                        cancelled = True
                        _start_next_locked()
                if not j:
                    self._json({"error": "任务不存在"}, 404)
                    return
                if not cancelled:
                    self._json({"error": f"任务已结束（{j['status']}），无需取消"}, 400)
                    return
                self._json({"ok": True, "status": "cancelled"})
                return
            if u.path == "/api/generate":
                # 补排五线谱/转调谱/双声部（--jianpu-only 同款链路，不重跑模型）
                song = (ROOT / body.get("name", "")).resolve()
                if ROOT.resolve() not in song.parents or not song.is_dir():
                    self._json({"error": "只允许对产物根下的歌曲目录操作"}, 403)
                    return
                has_lab = any((song / f).exists() for f in
                              ("beat.lab", "melody_vocal.lab", "melody_full.lab", "events.tsv"))
                if not has_lab:
                    self._json({"error": "该目录没有转写标注（beat.lab / melody lab），请先转写"}, 400)
                    return
                try:
                    self._json(gen_products(song, body.get("what", ""), body.get("transpose", "")))
                except Exception as e:
                    self._json({"error": f"{type(e).__name__}: {e}"[:500]}, 500)
                return
            if u.path == "/api/delete-group":
                # 网页「编辑模式」里的 ×：删掉一组谱面产物。
                # 不 rmtree——谱面可能被人手工改过，删了就是毁稿；整目录 move 进 .trash/（同盘改名，瞬时）
                song = (ROOT / body.get("song", "")).resolve()
                if ROOT.resolve() not in song.parents or not song.is_dir():
                    self._json({"error": "只允许对产物根下的歌曲操作"}, 403)
                    return
                group = str(body.get("group", ""))
                if (not group or group in (".", "..") or "/" in group or "\\" in group
                        or group.startswith(".")):
                    self._json({"error": f"组名不合法：{group!r}"}, 400)
                    return
                target = song / group
                if target.is_symlink() or not target.is_dir():
                    self._json({"error": f"「{group}」不是歌曲目录下的普通子目录"}, 400)
                    return
                # 只删页面上认作谱面组的目录：base-* / notation（旧引擎备份、模型中间产物）一律挡掉
                if group not in (song_summary(song) or {}).get("groups", {}):
                    self._json({"error": f"「{group}」不是可删除的谱面组"}, 400)
                    return
                trash = ROOT / ".trash" / f"{song.name}__{group}__{time.strftime('%Y%m%d-%H%M%S')}"
                try:
                    trash.parent.mkdir(exist_ok=True)
                    shutil.move(str(target), str(trash))
                except Exception as e:
                    self._json({"error": f"{type(e).__name__}: {e}"[:300]}, 500)
                    return
                self._json({"ok": True, "trash": str(trash)})
                return
            if u.path == "/api/delete-song":
                # 首页卡片上的 ×：整首歌（全部谱面组 + 标注 + 原曲副本）移进 .trash/。
                # 同样不 rmtree；正在转写/排队中的歌挡掉，别把模型正在写的目录搬走
                name = str(body.get("name", ""))
                song = (ROOT / name).resolve()
                if (not name or "/" in name or "\\" in name or name.startswith(".")
                        or song.parent != ROOT.resolve()):
                    self._json({"error": f"歌名不合法：{name!r}"}, 400)
                    return
                if song.is_symlink() or not song.is_dir():
                    self._json({"error": "不是产物根下的歌曲目录"}, 400)
                    return
                # 只认页面上看得见的卡片：没有谱面组的目录（模型中间产物等）不让从这儿删
                if not song_summary(song):
                    self._json({"error": f"「{name}」不是曲库里的歌（没有可显示的谱面组）"}, 400)
                    return
                trash = ROOT / ".trash" / f"{song.name}__card__{time.strftime('%Y%m%d-%H%M%S')}"
                # 查队列和搬目录都在队列锁里：否则刚查完空闲、队列里的任务正好起来开始写
                with _Q_LOCK:
                    busy = next((j for j in JOBS if _job_touches_song(j, song)), None)
                    if busy:
                        self._json({"error": f"这首歌还在队列里（{busy['status']}，任务 #{busy['id']}），"
                                             "先等它结束或取消再删"}, 409)
                        return
                    try:
                        trash.parent.mkdir(exist_ok=True)
                        shutil.move(str(song), str(trash))
                    except Exception as e:
                        self._json({"error": f"{type(e).__name__}: {e}"[:300]}, 500)
                        return
                self._json({"ok": True, "trash": str(trash)})
                return
            if u.path in ("/api/copy-group", "/api/rename-group"):
                # 复制/重命名一组谱面：改稿前的常用操作，整目录搬（含 .bak 备份与已排的图）
                song = (ROOT / body.get("song", "")).resolve()
                if ROOT.resolve() not in song.parents or not song.is_dir():
                    self._json({"error": "只允许对产物根下的歌曲操作"}, 403)
                    return
                group = str(body.get("group", ""))
                to = str(body.get("to", "")).strip()

                def bad_name(n: str) -> bool:
                    return (not n or n in (".", "..") or "/" in n or "\\" in n
                            or n.startswith(".") or n.startswith(SKIP_PREFIX) or len(n) > 80)

                if bad_name(group) or bad_name(to):
                    self._json({"error": "组名不合法：不能为空、不能带路径分隔符，不能以 . / base- / notation 开头"}, 400)
                    return
                if group == to:
                    self._json({"error": "新名字和原来一样"}, 400)
                    return
                src = song / group
                if src.is_symlink() or not src.is_dir():
                    self._json({"error": f"「{group}」不是歌曲目录下的普通子目录"}, 400)
                    return
                if group not in (song_summary(song) or {}).get("groups", {}):
                    self._json({"error": f"「{group}」不是可操作的谱面组"}, 400)
                    return
                dst = song / to
                if dst.exists() or dst.is_symlink():
                    self._json({"error": f"「{to}」已存在，换个名字或先删掉那一组"}, 409)
                    return
                try:
                    if u.path == "/api/copy-group":
                        shutil.copytree(src, dst)
                    else:
                        shutil.move(str(src), str(dst))
                except Exception as e:
                    self._json({"error": f"{type(e).__name__}: {e}"[:300]}, 500)
                    return
                self._json({"ok": True, "group": to})
                return
            if u.path == "/api/open":
                # 在系统文件管理器里打开产物根目录/歌曲文件夹/原曲所在文件夹；
                # lrcSong＝用默认程序打开这首歌生效的 .lrc 文件本身（常在原曲旁边，产物根之外）
                src_song = body.get("sourceSong")
                lrc_song = body.get("lrcSong")
                rel = body.get("path", "")
                if lrc_song:
                    lrc = find_lrc(str(lrc_song))
                    target = Path(lrc).resolve() if lrc else None
                    if not target or not target.is_file():
                        self._json({"error": "这首歌找不到 .lrc：放进歌曲目录，或定位原曲后把同名 .lrc 放在它旁边"}, 404)
                        return
                elif src_song:
                    src = audio_source_of(load_audio_sources(), src_song)
                    target = Path(src).resolve().parent if src else None
                    if not target or not target.is_dir():
                        self._json({"error": "原曲未记录或文件不存在"}, 404)
                        return
                elif rel:
                    target = (ROOT / rel).resolve()
                    if ROOT.resolve() not in target.parents or not target.is_dir():
                        self._json({"error": "只允许打开产物根目录下的歌曲文件夹"}, 403)
                        return
                else:
                    target = ROOT.resolve()
                # 3C：打开位置同样先授权（静态根 / 音源登记内直接允许；否则需 open_location Grant）。
                # 目标一律规范化后再判定，且实际打开的就是同一路径。
                try:
                    target = Path(target).expanduser().resolve(strict=False)
                except (OSError, ValueError, RuntimeError):
                    self._json({"error": "打开位置无法解析"}, 403)
                    return
                allowed = is_path_allowed(target) or picked_allowed(target)
                if not allowed:
                    nonce = (self.headers.get("X-Select-Nonce") or "").strip()
                    allowed = selection_authorize_import(
                        nonce, target, platform=sys.platform, op="open_location") is not None
                if not allowed:
                    self._json({"error": "打开位置不在授权范围内"}, 403)
                    return
                if sys.platform == "win32":
                    subprocess.Popen(["explorer", str(target)])
                elif sys.platform == "darwin":
                    subprocess.Popen(["open", str(target)])
                else:
                    subprocess.Popen(["xdg-open", str(target)])
                self._json({"ok": True, "path": str(target)})
                return
            if u.path == "/api/save":
                rel = body.get("path", "")
                target = (ROOT / rel).resolve()
                # 只允许写某产物组里的 score.jp，且必须在产物根内
                if (ROOT.resolve() not in target.parents or target.name != "score.jp"):
                    self._json({"error": "只允许保存产物组里的 score.jp"}, 403)
                    return
                if target.exists():
                    bak = bak_name(target)
                    bak.write_text(target.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(body.get("source", ""), encoding="utf-8", newline="\n")
                # 数字谱跟着谱面走：各谱组同一套（同目录 score.je.txt）
                self._json({"ok": True, "path": str(target), "je": rebuild_je(target)})
                return
            if u.path == "/api/lyric-lines":
                # 改一行的状态：auto 摘掉条目、skip 不唱、fixed 用人工摊好的槽
                grp = group_of(body.get("path"))
                if not grp:
                    self._json({"error": "只允许改产物根下某一组谱面的词行状态"}, 403)
                    return
                op = str(body.get("op") or "")
                key = str(body.get("key") or "").strip()[:200]
                with _L_MODES_LOCK:
                    modes = load_lyric_modes(grp)
                    if op == "clear":
                        modes = {}
                    elif op in ("set", "unset"):
                        if not key:
                            self._json({"error": "缺少词行的键（时间戳|歌词）"}, 400)
                            return
                        if op == "unset":
                            modes.pop(key, None)
                        else:
                            state = str(body.get("mode") or "")
                            if state == "auto":
                                modes.pop(key, None)
                            elif state == "skip":
                                modes[key] = {"mode": "skip"}
                            elif state == "fixed":
                                slots = body.get("slots")
                                if (not isinstance(slots, list) or not 0 < len(slots) <= 400
                                        or not all(isinstance(x, str) and len(x) <= 24 for x in slots)):
                                    self._json({"error": "slots 要是一串不长的字符串（一个槽一个音）"}, 400)
                                    return
                                entry = {"mode": "fixed", "slots": slots}
                                # 副表只在长度与 slots 对上时才存：字改了就重算，别拿旧权重摊新词
                                for name in ("weights", "stretch", "ruby"):
                                    v = body.get(name)
                                    if isinstance(v, list) and len(v) == len(slots):
                                        entry[name] = v
                                modes[key] = entry
                            else:
                                self._json({"error": f"状态只认 auto / skip / fixed，收到 {state!r}"}, 400)
                                return
                    else:
                        self._json({"error": f"不认识的 op：{op!r}"}, 400)
                        return
                    save_lyric_modes(grp, modes)
                self._json({"ok": True, "modes": modes})
                return
            if u.path == "/api/lyric-lines-import":
                # ⟲ 从 L: 反解：把固化的扁平 L: 拆成「每行一份固定槽」，只写 .lyric-lines.json
                grp = group_of(body.get("path"))
                if not grp:
                    self._json({"error": "只允许对产物根下某一组谱面反解歌词"}, 403)
                    return
                self._json(lyric_lines_import(grp))
                return
            if u.path == "/api/lyric-audio-fix":
                # 🔧 应用偏移修复：把音频裁判差值写回 .lrc 时间戳（先留档），状态表键跟着迁移
                grp = group_of(body.get("path"))
                if not grp:
                    self._json({"error": "只允许修产物根下某一组谱面对应的 .lrc"}, 403)
                    return
                mode = str(body.get("mode") or "")
                if mode not in ("uniform", "lines"):
                    self._json({"error": f"修复模式只认 uniform / lines，收到 {mode!r}"}, 400)
                    return
                self._json(lyric_audio_fix(grp, mode))
                return
            if u.path == "/api/lyric-freeze":
                # 📌 固化 / ✂ 解除：真的改盘上的 score.jp（先备份），写完按同一条链重排位图
                grp = group_of(body.get("path"))
                if not grp:
                    self._json({"error": "只允许固化产物根下某一组谱面的词"}, 403)
                    return
                op = str(body.get("op") or "freeze")
                if op not in ("freeze", "unfreeze"):
                    self._json({"error": f"不认识的 op：{op!r}"}, 400)
                    return
                try:
                    self._json(freeze_lyrics(grp, op, str(body.get("lyricVoice") or ""),
                                             solfa=body.get("solfa") is True))
                except Exception as e:
                    self._json({"error": f"{type(e).__name__}: {e}"[:500]}, 500)
                return
            if u.path == "/api/render":
                # 改了 score.jp 不必重跑转写：按盘上的脚本重排这一组的 svg/png/pdf
                # （五线谱只在预览里实时渲染，不落独立谱组）
                rel = body.get("path", "")
                target = (ROOT / rel).resolve()
                if ROOT.resolve() not in target.parents or not target.is_dir():
                    self._json({"error": "只允许重排产物根下某一组谱面"}, 403)
                    return
                formats = body.get("formats") or ["svg", "png", "pdf"]
                if not isinstance(formats, list):
                    self._json({"error": "formats 要是数组"}, 400)
                    return
                try:
                    self._json(render_group(target, [str(f) for f in formats],
                                            lyric=bool(body.get("lyrics")),
                                            lyric_voice=str(body.get("lyricVoice") or ""),
                                            solfa=body.get("solfa") is True))
                except Exception as e:
                    self._json({"error": f"{type(e).__name__}: {e}"[:500]}, 500)
                return
            if u.path == "/api/octave":
                # 「↕ 应用八度」：真的改盘上的谱，不只是预览
                rel = body.get("path", "")
                target = (ROOT / rel).resolve()
                if ROOT.resolve() not in target.parents or not target.is_dir():
                    self._json({"error": "只允许调整产物根下某一组谱面"}, 403)
                    return
                try:
                    shift = int(body.get("shift"))
                except (TypeError, ValueError):
                    self._json({"error": "shift 要是整数"}, 400)
                    return
                if shift not in (-2, -1, 1, 2):
                    self._json({"error": "八度偏移只接受 ±1 / ±2"}, 400)
                    return
                try:
                    self._json(shift_group_octave(target, shift))
                except Exception as e:
                    self._json({"error": f"{type(e).__name__}: {e}"[:500]}, 500)
                return
            if u.path == "/api/audio-scan":
                # 首页「音频裁判」＝逐首异步跑 TIFA；工作页带 song ＝只算这一首（`--exact`）。
                # 只写 .lrc-audio.json 和 .lrc-audio-lines/，产物/谱面/歌词一个字不动。进度走 GET
                self._json(start_audio_scan(bool(body.get("all")), str(body.get("song") or "")))
                return
            if u.path == "/api/lyrics-scan":
                # 首页「配词体检」：只读跑一遍 attachLyrics，写 .lyric-stats.json 缓存，
                # 产物一个字不动。全量几十首、几秒，同步返回即可（前端按钮转完再重排卡片）
                self._json(scan_lyrics())
                return
            if u.path == "/api/kana":
                # 「字→かな」：给这一首日文歌生成 kana.lab（汉字读音底稿），只写这一个文件
                self._json(kana_generate(str(body.get("song") or ""), bool(body.get("force"))))
                return
            if u.path == "/api/kana-off":
                # 「关掉注音」：备份后删掉 kana.lab。谱面上已固化的假名与小字归「✂ 解除」管
                self._json(kana_off(str(body.get("song") or "")))
                return
            if u.path == "/api/chords":
                # 「现场补跑和弦」：只重跑 Tsumugi-Chords，写这一首的 chord.lab（旧件先备份）
                self._json(chords_generate(str(body.get("song") or "")))
                return
            if u.path == "/api/genres":
                # 「识别题材」：只跑 Tsumugi-Genres，写这一首的 genres.json（旧件先备份）
                self._json(genres_generate(str(body.get("song") or "")))
                return
            if u.path == "/api/recut-meter":
                # 「重切节奏」：beat-v7u 重切这一首的拍网格+逐小节拍号，再重排简谱（旧件备份；失败回退）
                self._json(recut_meter_generate(str(body.get("song") or "")))
                return
            self._json({"error": "not found"}, 404)
        except Exception as e:  # 子进程崩溃/超时等
            self._json({"error": f"{type(e).__name__}: {e}"[:500]}, 500)

    def _soundfont(self, rel: str):
        """试听音色采样（/sf/<目录>/<音名>.mp3）。目录白名单固定两套，只读，
        文件永不变化 → 允许浏览器长缓存（一曲几十个采样只拉一次）"""
        parts = rel.split("/")
        full = None
        if (len(parts) == 2
                and parts[0] in ("acoustic_grand_piano-mp3", "harmonica-mp3")):
            cand = (SOUNDFONTS / parts[0] / parts[1]).resolve()
            if SOUNDFONTS.resolve() in cand.parents:
                full = cand
        if (not full or full.suffix != ".mp3" or not full.is_file()):
            self._json({"error": "not found"}, 404)
            return
        self._send(200, full.read_bytes(), "audio/mpeg",
                   {"Cache-Control": "public, max-age=31536000, immutable"})

    def _media(self, rel: str):
        full = (ROOT / rel).resolve()
        if ROOT.resolve() not in full.parents or not full.is_file():
            self._json({"error": "not found"}, 404)
            return
        ctype = media_type(full)
        data = full.read_bytes()
        rng = self.headers.get("Range")
        if rng and full.suffix in (".wav", ".mp3"):
            m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if m:
                start = int(m.group(1) or 0)
                end = int(m.group(2)) if m.group(2) else len(data) - 1
                end = min(end, len(data) - 1)
                self._send(206, data[start:end + 1], ctype, {
                    "Content-Range": f"bytes {start}-{end}/{len(data)}",
                    "Accept-Ranges": "bytes",
                })
                return
        self._send(200, data, ctype,
                   {"Accept-Ranges": "bytes"} if full.suffix in (".wav", ".mp3") else None)

    def _download_headers(self, name: str, ctype: str, size: int):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", content_disposition(name))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()

    def _download(self, query: str):
        qs = parse_qs(query)
        song, group = qs.get("name", [""])[0], qs.get("group", [""])[0]
        data = download_items(song, group)
        if data is None:
            self._json({"error": "只能下载产物根下某一组谱面"}, 403)
            return
        gd = (ROOT / song / group).resolve()
        if qs.get("pack", [""])[0] == "1":
            if not data["packable"]:
                self._json({"error": data["packNote"] or "这一组不能打包"}, 413)
                return
            buf = io.BytesIO()
            try:
                with zipfile.ZipFile(buf, "w") as z:
                    for it in data["files"]:
                        p = (gd / it["file"]).resolve()
                        if gd not in p.parents:
                            continue
                        # png/pdf 本身已压缩，再 deflate 只是白烧 CPU
                        store = p.suffix.lower() in (".png", ".pdf", ".jpg")
                        z.writestr(it["label"], p.read_bytes(),
                                   compress_type=zipfile.ZIP_STORED if store
                                   else zipfile.ZIP_DEFLATED)
            except OSError as e:
                self._json({"error": f"打包失败：{e}"}, 500)
                return
            raw = buf.getvalue()
            self._download_headers(data["base"] + ".zip", "application/zip", len(raw))
            self.wfile.write(raw)
            return
        fname = qs.get("file", [""])[0]
        hit = next((x for x in data["files"] if x["file"] == fname), None)
        if not hit:
            self._json({"error": "这个文件不在可下载清单里"}, 404)
            return
        full = (gd / fname).resolve()
        if gd not in full.parents or not full.is_file():
            self._json({"error": "文件不存在"}, 404)
            return
        try:
            # 流式下发：不复用 _media 的 read_bytes，长 PDF / 大 PNG 不占整份内存
            self._download_headers(hit["label"], media_type(full), full.stat().st_size)
            with full.open("rb") as f:
                shutil.copyfileobj(f, self.wfile)
        except (OSError, BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    # 产物根目录不存在不是错误：新 clone 的机器上还没转写过任何歌，
    # 这时网页应当照常起来（空列表 + 能从页面上传音频发起第一次转写）。
    # 不建的话 /api/songs 的 ROOT.iterdir() 会直接 500。
    if not ROOT.is_dir():
        try:
            ROOT.mkdir(parents=True, exist_ok=True)
            print(f"产物根目录原本不存在，已创建：{ROOT}")
        except OSError as e:
            sys.exit(f"产物根目录不存在且无法创建：{ROOT}（{e}）\n"
                     f"        想换位置：设置环境变量 SHEETSAGE2_OUT_ROOT 指向已有产物目录")
    print(f"产物根目录：{ROOT}")
    for _note in STARTUP_NOTICES:
        print(f"[paths] {_note}")
    # 允许根自查：某个目录 browse / 试听 / 导入被 403 时，先在这里看它在不在范围里。
    # 授权只在服务端，改 JP_ALLOWED_ROOTS 需要重启；不给整盘通配的默认值。
    print("文件访问范围（只读浏览 / 试听 / 导入 / 打开位置）:")
    for _r in ALLOWED_STATIC_ROOTS:
        print(f"  - {_r}")
    print("  + 已登记音源的文件与所在目录（audio_sources.json，随登记变化）")
    _fstate = fixed_roots_status()
    if _fstate["source"] == "legacy":
        print(f"  ! 固定授权仍读旧位置：{_fstate['activeFile']}")
        print(f"    新位置：{_fstate['file']}（首次固定/取消固定时自动复制过去，旧文件保留不删）")
    elif _fstate["legacyPresent"]:
        print(f"  ! 旧位置还留着 {_fstate['legacyFile']}（已不生效，确认新位置无误后可自行归档）")
    if not (os.environ.get("JP_ALLOWED_ROOTS") or "").strip():
        print(f"  其他目录被 403 时：先设 JP_ALLOWED_ROOTS（多个用 {os.pathsep} 分隔）再重启本服务")
    print(f"打开 http://127.0.0.1:{PORT}")
    if not STATE_HOME.exists():
        # 首跑指引：不做修复、不下载，只让人有一条命令看清缺什么。
        print(f"首跑自检（只读，不建目录 / 不下载 / 不授权）：python doctor.py")
    _restore_queue()  # 重启恢复：接手没跑完的、重新排队被打断的
    if os.environ.get("JP_MONITOR_DISABLE") != "1":
        threading.Thread(target=_monitor_loop, daemon=True).start()
    if IS_WIN:
        threading.Thread(target=_keep_awake_loop, daemon=True).start()
    else:
        # Linux 常驻锁：不等第一个任务起来才挡睡眠（任务之间那几分钟机器照样能睡过去）
        threading.Thread(target=_resident_inhibit_loop, daemon=True).start()
    # 首页「词」标记的颜色来自配词体检：起服务时在后台补跑一次（全量几秒），
    # 不挡首屏，也不必等用户找到那个按钮
    threading.Thread(target=scan_lyrics, daemon=True).start()
    # 源音频标签缓存同理：换机器/换音源后的第一次不拖慢首屏
    threading.Thread(target=warm_audio_tags, daemon=True).start()
    # 曲库索引也在后台先扫一遍：首屏 /api/songs 直接读缓存
    threading.Thread(target=warm_songs_index, daemon=True).start()
    try:
        SERVER = _open_server()
    except OSError as e:
        # 两种常见失败分清楚：
        #   10048 = 端口已被别的进程（多半就是另一个本服务实例）绑着；
        #   10013 = 落在 Hyper-V / WSL / Docker 的保留区，netstat 看不到监听但 bind 被拒。
        if getattr(e, "winerror", None) == 10048:
            sys.exit(
                f"端口 {PORT} 已被占用：已经有一个本服务实例在跑，或者别的程序占着它。\n"
                f"  先确认：netstat -ano | findstr :{PORT}\n"
                f"  只想看已经在跑的那份：直接开 http://127.0.0.1:{PORT}/\n"
                f"  想另起一份：python server.py 另一个端口；或用 start-score-browser.cmd（会自动挑端口并识别已有实例）"
            )
        sys.exit(
            f"端口 {PORT} 绑不上：{e}\n"
            f"  若是 WinError 10013，多半是系统保留了这段 TCP 端口，看：\n"
            f"    netsh interface ipv4 show excludedportrange protocol=tcp\n"
            f"  换一个端口重跑：python server.py 8385；或用 start-score-browser.cmd（会自动挑能绑的端口）"
        )
    # 记下实际用的端口：下次双击脚本先看这里，避免在顺延端口后又起一份新实例。
    # 写 RUNTIME_HOME（代码目录可能只读）；旧位置的 .port 由启动器只读回退。
    try:
        PORT_FILE.parent.mkdir(parents=True, exist_ok=True)
        PORT_FILE.write_text(str(PORT), encoding="ascii")
    except OSError:
        pass
    SERVER.serve_forever()
