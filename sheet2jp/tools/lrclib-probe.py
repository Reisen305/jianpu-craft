#!/usr/bin/env python3
"""
LRCLIB 覆盖率探测（只读）

拿 SheetSage2 转写目录 `outputs/audio/sheetsage2` 下的全部曲目，逐个去 LRCLIB 问
「有没有这首歌的歌词」，最后给一份覆盖率表。目的是回答：歌词通道上线后，多少比例的
曲目真的能自动配上词。

曲名解析的优先级：
  1. 音频文件的标签（artist / title / duration）—— 文件夹名来自 B 站下载时满是
     ` - 1.1(Av123,P1)` 这种尾巴，只有标签里的才是真曲名
  2. 文件夹名兜底剥壳

查询链路（命中即停，不拿模糊结果糊弄）：
  a. `GET /api/get` 精确的 Artist + Title（有时长就一并对）
  b. `GET /api/search?track_name&artist_name`，挑曲名归一化后相同的那条
  c. `GET /api/search?q=<title>`，同样要求曲名对得上

用法：
  python3 tools/lrclib-probe.py                      # 全量跑
  python3 tools/lrclib-probe.py --limit 5 --dry-run  # 只看打算怎么问，不发请求
  python3 tools/lrclib-probe.py --no-save            # 不落 .lrclib 缓存

产出：
  stdout                        人读的覆盖率表
  <corpus>/.lrclib/report.json  机器读的完整结果
  <corpus>/.lrclib/lrc/<曲>.lrc 命中的歌词（后续分析直接读，不用再联网）
"""
import argparse
import http.client
import json
import os
import re
import socket
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CORPUS = (Path(os.environ["SHEETSAGE2_OUT_ROOT"]) if os.environ.get("SHEETSAGE2_OUT_ROOT")
          else (Path(os.environ["SHEET2JP_AI_ROOT"]) / "outputs" / "audio" / "sheetsage2"
                if os.environ.get("SHEET2JP_AI_ROOT") else None))
API = "https://lrclib.net"
UA = "sheet2jp-lrcprobe/0.1 (local pipeline probe; no public URL)"
# 文档说「已识别客户端」约 90 次/分，这里取 ~60 次/分留余量
DELAY = 1.0
RETRIES = 4

NON_SONG = {"transcribe-logs", ".uploads", ".lrclib", "test_progression"}
SUFFIX_RE = re.compile(r"\s*[-–—]\s*\d+\.\d+\s*\(Av\d+[^)]*\)", re.I)  # B 站下载尾巴 ` - 1.1(Av2563700,P1)`
DECOR_RE = re.compile(r"[【】\[\]()（）「」『』“”\"'‘’·、,，.。!！?？:：;；/／\\|｜~～\-—―+＋]+")
TAG_RE = re.compile(r"\((?:Cover[^)]*|Inst\.?|Off\s*Vocal|伴奏|纯音乐)[^)]*\)", re.I)
# 下载站加的版本尾巴：中英文括号里的 Cover / VOCAL版 / Instrumental / Piano Version …
VERSION_RE = re.compile(
    r"[(（\[][^)）\]]*(?:cover|off vocal|オフボーカル|instrumental|inst\.?|伴奏|纯音乐|"
    r"vocal|ボーカル|arrange|ver\.?|tv ?size|piano version|版)[^)）\]]*[)）\]]", re.I)
# 文件夹名里的音轨号：`02 Hinagiku`、`1-06.Halbmond`、`03. 第四十四次落日`
TRACKNO_RE = re.compile(r"^\d+(?:-\d+)?[.、]\s*")
AUDIO_EXT = (".mp3", ".flac", ".wav", ".m4a", ".ogg")
WORKERS = 6  # 这台机器到 lrclib.net 的单次往返动辄十几秒，靠并发把总耗时压下来
TIMEOUT = 12
GAP = 0.7  # 两次请求之间的最小间隔（≈85 次/分，仍在「已识别客户端」额度内）


def _connect_prefer_v6(self):
    """实测到 lrclib.net 的 IPv4 经常握手超时（20s 无响应），IPv6 才通。
    urllib 取的是 getaddrinfo 的第一条，这里改成「IPv6 优先，每条 8s 超时逐个试」。
    """
    last = None
    infos = socket.getaddrinfo(self.host, self.port or 443, 0, socket.SOCK_STREAM)
    infos.sort(key=lambda a: 0 if a[0] == socket.AF_INET6 else 1)
    for info in infos:
        sock = None
        try:
            sock = socket.socket(info[0], socket.SOCK_STREAM)
            sock.settimeout(min(self.timeout or TIMEOUT, 8))
            sock.connect(info[4])
            # Python 3.13 起 HTTPSConnection 不再保证有 `_host`，退回公开的 self.host
            host = getattr(self, "_host", None) or self.host
            self.sock = self._context.wrap_socket(sock, server_hostname=host)
            return
        except OSError as e:  # noqa: BLE001
            last = e
            if sock:
                sock.close()
    raise last


http.client.HTTPSConnection.connect = _connect_prefer_v6

_gate = threading.Lock()
_last_call = [0.0]


def _wait_turn():
    """全局节流：两个请求之间至少隔 GAP 秒。"""
    with _gate:
        now = time.monotonic()
        wait = max(0.0, GAP - (now - _last_call[0]))
        _last_call[0] = max(now, now + wait)
    if wait:
        time.sleep(wait)


def norm(s: str) -> str:
    """归一化：全角半角、大小写、装饰标点、空格全抹掉，只留「是不是同一首」。"""
    s = unicodedata.normalize("NFKC", s or "").casefold()
    s = DECOR_RE.sub("", s)
    return re.sub(r"\s+", "", s)


def read_tags(path: Path):
    """用 mutagen 读标签。返回 (artist, title, duration, album)，读不到给 None。"""
    try:
        from mutagen import File

        tags = File(str(path))
        if tags is None:
            return None, None, None, None
        info = tags.tags or {}

        def pick(*keys):
            for k in keys:
                v = info.get(k)
                if v:
                    return str(v[0])
            return None

        artist = pick("artist", "ARTIST", "©ART", "albumartist", "ALBUMARTIST", "aART")
        title = pick("title", "TITLE", "©nam")
        album = pick("album", "ALBUM", "©alb")
        return artist, title, getattr(tags.info, "length", None), album
    except Exception:  # noqa: BLE001
        return None, None, None, None


def parse_folder_name(name: str):
    """文件夹名兜底：`03. xxx - yyy` → (artist, title)。"""
    base = SUFFIX_RE.sub("", name).strip()
    base = re.sub(r"^\d+[.、]\s*", "", base)  # 音轨号 `03. `
    parts = [p.strip() for p in re.split(r"\s+-\s+|\s+–\s+", base) if p.strip()]
    if len(parts) >= 2:
        # 也有写反的（`儚い願い - Famishin`），一律首段当 artist、其余当 title
        return parts[0], " - ".join(parts[1:]).replace("+", " ").strip()
    return None, base or None


def seek_source(folder: Path, sources: dict):
    """找这首的音源文件：audio_sources.json 优先，其次 .uploads，最后遍历自己的输出目录。"""
    src = sources.get(folder.name)
    if isinstance(src, dict):  # 有的条目写成 {"posix": "..."}
        src = src.get("posix") or src.get("win") or ""
    if isinstance(src, str) and src:
        p = Path(src.replace("//", "/"))
        if p.exists():
            return p
    up = CORPUS / ".uploads"
    for ext in AUDIO_EXT:
        cand = up / f"{folder.name}{ext}"
        if cand.exists():
            return cand
    for h in sorted(folder.rglob("*")):
        if h.is_file() and h.suffix.lower() in AUDIO_EXT:
            return h
    return None


def http_json(url: str, retries=RETRIES):
    """GET 一个 JSON。超时 / 5xx / 网络错都退避重试；400/404 直接 None。"""
    last = None
    for attempt in range(retries):
        _wait_turn()
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            if e.code in (400, 404):
                # 400 = 参数不合法（比如 artist 为空），重试也没用；404 = 库里没这首
                return None
            last = f"HTTP {e.code} {body[:120]}"
            time.sleep(2 * (attempt + 1))
        except Exception as e:  # noqa: BLE001
            last = repr(e)[:120]
            time.sleep(1 + attempt)
    print(f"    ! 请求失败（{retries} 次）：{last} → {url[:90]}", file=sys.stderr)
    return None


def api_get(artist, title, duration=None):
    q = {"artist_name": artist, "track_name": title}
    if duration:
        q["duration"] = str(round(duration))
    return http_json(f"{API}/api/get?{urllib.parse.urlencode(q)}")


def api_search(track=None, artist=None, q=None):
    params = {"q": q} if q else {"track_name": track, "artist_name": artist}
    return http_json(f"{API}/api/search?{urllib.parse.urlencode(params)}") or []


def core(s: str) -> str:
    """曲名「核」：剥掉版本说明与音轨号，再交给 norm。
    `Endless Road 长笛&口琴版（无尽的路）（Cover fumika）` 里的（…）是下载站加的，
    LRCLIB 上只有 `Endless Road`；反过来也更严——不剥的话两边永远对不上。
    """
    s = TAG_RE.sub("", s or "")
    s = VERSION_RE.sub("", s)
    s = TRACKNO_RE.sub("", s.strip())
    return norm(s)


def same_song(rec, title, duration=None):
    """认「是不是同一首」：曲名核心必须相等（版本说明、音轨号、装饰标点都不算）。
    艺人故意不比——同一个圈名常有好几种写法（洛天依 / Luo Tianyi / 洛天依,乐正绫），
    只要曲名能对上唯一的就算命中。时长两边都有且差超过 5 秒，说明是不同版本，踢掉。
    """
    if core(rec.get("trackName")) != core(title):
        return False
    rd = rec.get("duration")
    if rd and duration and abs(rd - duration) > 5:
        return False
    return True


def pick(recs, title, duration=None):
    if not recs:
        return None
    ok = [r for r in recs if same_song(r, title, duration)]
    if not ok:
        return None
    if duration:
        ok.sort(key=lambda r: abs((r.get("duration") or 0) - duration))
    return ok[0]


def ask(row: dict, corpus: Path, save=True, fast=False):
    """问 LRCLIB。链路按 --fast 不同而不同：
      · fast：一次 `search?q=<artist> <title>`（过滤规则不变，只是少了递进重试）
      · 默认：精确 get → q(artist+title) → 字段搜索 → q(title)，命中即停
    结果原地写回 row，并顺手把歌词存进 `<corpus>/.lrclib/lrc/`。"""
    artist, title, dur = row["artist"], row["title"], row["duration"]
    rec, how = None, None
    chain = ["q-both"] if fast else ["get", "q-both", "search", "search-q"]
    for step in chain:
        if step == "get":
            if not artist:
                continue
            r = api_get(artist, title, dur)
            cand, how = (r, step) if isinstance(r, dict) else (None, None)
        elif step == "q-both":
            cand = pick(api_search(q=f"{artist} {title}".strip()), title, dur)
        elif step == "search":
            cand = pick(api_search(track=title, artist=artist), title, dur) if artist else None
        else:
            cand = pick(api_search(q=title), title, dur)
        if cand:
            rec, how = cand, step
            break

    if rec is None:
        row.update({"match": None, "kind": "none"})
        print(f"    ✗ {row['song']}：没找到", flush=True)
        return row
    kind = classify(rec)
    row.update({"match": how, "kind": kind,
                "lrclib_artist": rec.get("artistName"), "lrclib_track": rec.get("trackName"),
                "lrclib_album": rec.get("albumName"), "lrclib_duration": rec.get("duration"),
                "synced_len": len(rec.get("syncedLyrics") or ""),
                "plain_len": len(rec.get("plainLyrics") or "")})
    print(f"    ✓ {row['song']} [{how}] → {rec.get('artistName')} / {rec.get('trackName')} [{kind}]", flush=True)
    if save:
        lyric = (rec.get("syncedLyrics") or rec.get("plainLyrics") or "").strip()
        if lyric:
            out = corpus / ".lrclib" / "lrc"
            out.mkdir(parents=True, exist_ok=True)
            safe = re.sub(r"[/\x00]", "_", row["song"])
            (out / f"{safe}.lrc").write_text(lyric + "\n", encoding="utf-8")
    return row


def classify(rec):
    if rec.get("instrumental"):
        return "instrumental"
    if (rec.get("syncedLyrics") or "").strip():
        return "synced"
    if (rec.get("plainLyrics") or "").strip():
        return "plain"
    return "empty"


def main():
    global CORPUS
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default=(str(CORPUS) if CORPUS is not None else None))
    ap.add_argument("--limit", type=int, default=0, help="只跑前 N 首（试水用）")
    ap.add_argument("--dry-run", action="store_true", help="只打印打算怎么问，不发请求")
    ap.add_argument("--no-save", action="store_true", help="不落 .lrclib 缓存")
    ap.add_argument("--resume", action="store_true", help="跳过 .lrclib/report.json 里已经问过的曲目")
    ap.add_argument("--fast", action="store_true",
                    help="每首只发一个 search?q=<artist+title>（跳过 get/递进链路，快 3~4 倍）")
    args = ap.parse_args()
    if not args.corpus:
        ap.error("缺少 --corpus：请传语料/产物根目录，或设置 SHEETSAGE2_OUT_ROOT / SHEET2JP_AI_ROOT 环境变量")
    CORPUS = Path(args.corpus)
    corpus = CORPUS
    src_file = corpus / "audio_sources.json"
    sources = json.loads(src_file.read_text(encoding="utf-8")) if src_file.exists() else {}

    songs = []
    for d in sorted(corpus.iterdir()):
        if not d.is_dir() or d.name in NON_SONG or d.name.startswith("."):
            continue
        if not (d / "固定调简谱").exists() and not (d / "首调简谱").exists():
            continue  # 没有转写产物 = 不算进语料
        songs.append(d)
    if args.limit:
        songs = songs[: args.limit]

    report = corpus / ".lrclib" / "report.json"
    done = {}
    if args.resume and report.exists():
        done = {r["song"]: r for r in json.loads(report.read_text(encoding="utf-8")).get("songs", [])}
        print(f"（续跑：{report} 里已有 {len(done)} 条）", flush=True)

    print(f"语料：{corpus}\n曲目 {len(songs)} 首｜待问约 {len(songs) - len(done)} 首｜并发 {WORKERS}", flush=True)
    rows, pending = [], []
    for i, d in enumerate(songs, 1):
        name = d.name
        if name in done:
            rows.append(done[name])
            continue
        src = seek_source(d, sources)
        artist, title, duration, _album = read_tags(src) if src else (None, None, None, None)
        f_artist, f_title = parse_folder_name(name)
        from_tags = bool(artist or title)
        artist = (artist or f_artist or "").strip()
        title = (title or f_title or name).strip()
        dur = round(duration, 2) if duration else None
        row = {"song": name, "src": str(src) if src else None, "artist": artist,
               "title": title, "duration": dur, "from_tags": from_tags}
        rows.append(row)
        pending.append((i, row))
    for i, row in pending:
        print(f"[{i}/{len(songs)}] {row['song']}\n    问 → artist={row['artist']!r} "
              f"title={row['title']!r} dur={row['duration']}", flush=True)

    if not args.dry_run and pending:
        with ThreadPoolExecutor(max_workers=WORKERS) as ex:
            list(ex.map(lambda ir: ask(ir[1], corpus, save=not args.no_save, fast=args.fast), pending))
    results = rows

    # ---------- 汇总 ----------
    n = len(results)
    have = [r for r in results if r.get("match")]
    kinds = {k: sum(1 for r in results if r.get("kind") == k)
             for k in ("synced", "plain", "instrumental", "empty", "none")}
    with_tag = sum(1 for r in results if r.get("from_tags"))
    print("\n" + "=" * 60)
    print(f"曲目 {n} 首｜有音频标签 {with_tag}｜命中 {len(have)}（{len(have) / n:.0%}）")
    print(f"  逐行时间戳能用 {kinds['synced']}｜只有纯文本 {kinds['plain']}"
          f"｜标记纯音乐 {kinds['instrumental']}｜记录但没词 {kinds['empty']}｜查无此曲 {kinds['none']}")
    miss = [r["song"] for r in results if not r.get("match")]
    if miss:
        print(f"\n没找到的 {len(miss)} 首：")
        for m in miss:
            print(f"  - {m}")
    # 同一份源音频出现在多个语料条目里（stem 双声部 / 同一首转了两遍）
    dup = {}
    for r in have:
        dup.setdefault(f"{r['lrclib_artist']} / {r['lrclib_track']}", []).append(r["song"])
    print("\n重复命中同一首的：")
    for k, v in dup.items():
        if len(v) > 1:
            print(f"  - {k}：{len(v)} 条")
    print("=" * 60)

    report = corpus / ".lrclib" / "report.json"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps({"summary": {"total": n, "matched": len(have), "kinds": kinds},
                                  "songs": results}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n明细：{report}")


if __name__ == "__main__":
    main()
