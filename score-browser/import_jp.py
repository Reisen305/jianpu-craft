#!/usr/bin/env python3
"""把外来的 jpFun 谱脚本（.jp / .jpfun）导入产物根，整理成浏览器曲库认识的标准谱组。

为什么需要这一步：`songs_index()` 只认 `<歌名>/<谱组>/score.jp`（或 staff.abc / svg）。
从别处拷来的 `.jp` / `.jpfun` 常常直接躺在歌目录根上，扫描器会当成「没有谱组的空目录」
跳过；而且 CLI 只按 `.jp` 扩展名判断「这是脚本」，`.jpfun` 会被当成 SheetSage2 输出目录。

标准布局（导入后）：
    <产物根>/<歌名>/固定调简谱/score.jp
    <产物根>/<歌名>/固定调简谱/score.je.txt
    <产物根>/<歌名>/固定调简谱/score-1.svg / png / pdf ...
    <产物根>/<歌名>/result.json        （只在原本没有时写最小 title/artist）

用法：
    python3 score-browser/import_jp.py <文件或目录> [...]
    python3 score-browser/import_jp.py /path/Forever_Friends.jpfun
    python3 score-browser/import_jp.py /path/Air.on.the.G.string --dry-run

    --root DIR   产物根（默认 $SHEETSAGE2_OUT_ROOT 或 <AI>/outputs/audio/sheetsage2）
    --force      覆盖已有 固定调简谱/score.jp：旧脚本先备份成 score.jp.bak-时间戳，
                 旧的 score-*.svg/png/pdf 与 score.je.txt 一并清掉，避免残留页数
    --dry-run    只报告会做什么，不写任何文件
    --name NAME  单文件导入时指定歌名（多文件时不允许）
    --json       最后多打一行 JSON，给脚本/接口用

网页端「📄 导入简谱」走同一个模块，见 server.py 的 /api/import-jp。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

from node_runtime import node_available, node_bin

HERE = Path(__file__).resolve().parent
TOOLS = HERE.parent
SHEET2JP = TOOLS / "sheet2jp"
CLI = SHEET2JP / "dist" / "cli.mjs"
SCRIPT_EXTS = (".jp", ".jpfun")
GROUP = "固定调简谱"
GENERATED_GLOBS = ("score-*.svg", "score-*.png", "score-*.pdf",
                   "score.svg", "score.png", "score.pdf", "score.je.txt")
SKIP_DIRS = {"node_modules", "__pycache__", ".git", ".svn"}


def default_root() -> Path:
    env = os.environ.get("SHEETSAGE2_OUT_ROOT")
    # 仓库现在在 <AI 根>/tools/jianpu-craft/：产物根在仓库上两级
    return Path(env) if env else (TOOLS.parent.parent / "outputs" / "audio" / "sheetsage2")


def _safe_name(name: str) -> str:
    """歌名要能当目录名：去掉路径分隔与 Windows 非法字符，限长，空名给个兜底"""
    s = re.sub(r'[:?*|"<>\\/]', "_", str(name or "").strip())
    s = re.sub(r"\s+", " ", s).strip(" .")
    return (s[:80].rstrip(" .") or "imported")


def _header(text: str) -> dict:
    """从 jpFun 脚本头取 title / author / 调号；多行 H.author 用「 / 」连起来"""
    title, authors, sig, left = "", [], "", ""
    for raw in text.splitlines():
        m = re.match(r"^\s*H\.(title|author|signature|left)\s*:\s*(.+?)\s*$", raw)
        if not m:
            continue
        key, val = m.group(1), m.group(2)
        if key == "title":
            title = val
        elif key == "author":
            authors.append(val)
        elif key == "signature":
            sig = val
        elif key == "left":
            left = val
    artist = " / ".join(dict.fromkeys(authors))
    # 1=Db5 4/4 → Db（卡片的调性用；带八度的 C4 只取音名）
    # 固定调新稿把调号/拍号写在 H.left 的显式头里（@key(C) @meter(4,4)），没有 H.signature
    m = re.search(r"1\s*=\s*([A-Ga-g][#b]?m?)", sig) or re.search(r"@key\(\s*([A-Ga-g][#b]?)", left)
    key = ""
    if m:
        key = m.group(1)[0].upper() + m.group(1)[1:]
    return {"title": title, "artist": artist, "key": key}


def _summary(log: str) -> dict:
    """从 CLI 输出里捞「304 小节 · 558 音」这类统计，给 report.json 兜底"""
    out = {}
    m = re.search(r"(\d+)\s*小节\s*·\s*(\d+)\s*音", log)
    if m:
        out["bars"], out["notes"] = int(m.group(1)), int(m.group(2))
    m = re.search(r"(\d+/\d+)\s*·\s*(\d+)\s*BPM", log)
    if m:
        out["meter"], out["bpm"] = m.group(1), int(m.group(2))
    return out


def _real(p: Path) -> Path | None:
    """realpath 规范化；循环 symlink / 权限错误 / 其他异常返回 None（失败关闭，不扩权）。"""
    try:
        return Path(p).expanduser().resolve(strict=False)
    except (OSError, ValueError, RuntimeError):
        return None


def _under(target: Path, roots) -> bool:
    """target 是否等于某个已规范化根或在其真实子树内。"""
    for r in roots:
        try:
            target.relative_to(r)
            return True
        except ValueError:
            continue
    return False


def discover(path: Path, root_entries=()) -> list[Path]:
    """文件只认 .jp/.jpfun；目录递归找，跳过隐藏目录与依赖目录。
    root_entries 为已规范化的 (根路径, 是否可递归) 列表（服务端授权后传入）：
    目录逐级 realpath containment，越界 symlink 不展开、越界文件不收集，按真实目录去重防循环；
    解析失败跳过该候选，不中断其余导入。为空时（命令行本地工具）保持原有宽松遍历。"""
    top = _real(path)
    if top is None:
        return []
    if not root_entries:  # 无授权根上下文：本地 CLI 原语义
        if top.is_file():
            return [top] if top.suffix.lower() in SCRIPT_EXTS else []
        if not top.is_dir():
            return []
        found = []
        for p in sorted(top.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in SCRIPT_EXTS:
                continue
            if any(part.startswith(".") or part in SKIP_DIRS for part in p.parts):
                continue
            found.append(p)
        return found
    dir_roots = [r for r, recursive in root_entries if recursive]
    file_roots = [r for r, recursive in root_entries if not recursive]
    if top.is_file():
        return [top] if top.suffix.lower() in SCRIPT_EXTS and (
            _under(top, dir_roots) or top in file_roots) else []
    if not top.is_dir() or not _under(top, dir_roots):
        return []
    found: list[Path] = []
    visited: set[str] = set()  # 真实目录去重：symlink 环不会无限展开
    stack = [top]
    while stack:
        d = stack.pop()
        real_d = _real(d)
        if real_d is None or not _under(real_d, dir_roots) or str(real_d) in visited:
            continue
        visited.add(str(real_d))
        try:
            entries = sorted(d.iterdir())
        except OSError:
            continue  # 权限错误等：跳过该目录，不中断其余导入
        for e in entries:
            if e.name.startswith(".") or e.name in SKIP_DIRS:
                continue
            real_e = _real(e)
            if real_e is None:
                continue  # 循环 symlink / 解析失败：跳过该候选
            if e.is_dir():
                if _under(real_e, dir_roots):
                    stack.append(e)  # 只展开仍在授权子树内的目录
            elif e.is_file() and e.suffix.lower() in SCRIPT_EXTS:
                if _under(real_e, dir_roots) or real_e in file_roots:
                    found.append(real_e)
    return sorted(set(found))


def authorized_for_import(src: Path, *, static_roots, grant_roots=(), grant_files=()) -> tuple[Path, list] | None:
    """统一来源授权：src 规范化后必须在静态根 / Grant 根内，或是 Grant 精确文件。
    返回 (规范化路径, [(根, 是否可递归), ...])；不通过返回 None。
    授权根只取自调用方给出的已校验集合，这里绝不按来源路径自行猜测根。"""
    s = _real(src)
    if s is None:
        return None
    statics = []
    for r in static_roots:
        rr = _real(Path(r))
        if rr is not None:
            statics.append(rr)
    g_roots = [rr for rr in (_real(Path(r)) for r in grant_roots) if rr is not None]
    g_files = [rr for rr in (_real(Path(f)) for f in grant_files) if rr is not None]
    recursive = statics + g_roots  # 两类目录根合并：有 Grant 时静态根仍参与授权
    if s.is_file():
        ok = _under(s, recursive) or s in g_files
    else:
        ok = _under(s, recursive)
    if not ok:
        return None
    # 收敛到本次来源的授权范围：只带真实包含 src 的目录根，以及与本次范围相关的精确文件授权；
    # 不把其他 Grant / 静态根的无关范围带进 discover()。
    entries: dict[str, bool] = {}
    for r in recursive:
        if _under(s, [r]):
            entries[str(r)] = True
    for f in g_files:
        if f == s or (not s.is_file() and _under(f, [s])):
            entries[str(f)] = False  # 文件 Grant：只允许该文件，不递归父目录
    return s, [(Path(k), v) for k, v in entries.items()]


def song_of(script: Path, root: Path, name: str = "") -> str:
    """歌名：显式 --name > 产物根里的第一段目录名 > score.jp 的上级歌目录 > 文件名"""
    if name:
        return _safe_name(name)
    try:
        rel = script.resolve().relative_to(root.resolve())
        if len(rel.parts) >= 2 and rel.parts[1] in (GROUP, "首调简谱"):
            return _safe_name(rel.parts[0])
        if len(rel.parts) >= 2:
            return _safe_name(rel.parts[0])
    except ValueError:
        pass
    if script.stem.lower() == "score":
        # <歌名>/固定调简谱/score.jp → 歌名；<歌名>/score.jp（不在谱组里）→ 目录名
        if script.parent.name in (GROUP, "首调简谱"):
            return _safe_name(script.parent.parent.name)
        return _safe_name(script.parent.name)
    return _safe_name(script.stem)


def _remove_generated(group: Path) -> list[str]:
    """覆盖导入前清掉上一版生成的页与数字谱；score.jp 本身由调用方备份"""
    gone = []
    for pat in GENERATED_GLOBS:
        for p in group.glob(pat):
            try:
                p.unlink()
                gone.append(p.name)
            except OSError:
                pass
    return gone


def _free_name(root: Path, song: str, limit: int = 99) -> str:
    """同名谱组已在时找下一个空名字：`歌名 (2)`、`歌名 (3)`…，都不空就退回时间戳。"""
    for i in range(2, limit + 1):
        cand = _safe_name(f"{song} ({i})")
        if not (root / cand).exists():
            return cand
    return _safe_name(f"{song} ({time.strftime('%H%M%S')})")


def _install(text: str, root: Path, song: str, force: bool = False,
             dry_run: bool = False, source: str = "", on_conflict: str = "skip") -> dict:
    """把脚本文本落成 <root>/<歌名>/固定调简谱/score.jp 并排好页。

    盘上文件导入（import_one）与网页粘贴导入（import_text）共用这一段，
    产物规则只有一份：跳过、备份、清旧页、渲染、补 result.json / report.json。

    on_conflict 决定同名谱组已在时怎么办：skip（默认，报 skipped + conflict 给前端问人）、
    overwrite（旧 score.jp 先备份再覆盖）、rename（换 `歌名 (N)` 另存一份）。
    """
    root = root.resolve()
    song_dir = root / song
    group = song_dir / GROUP
    target = group / "score.jp"
    base = {"source": source, "song": song, "group": str(group), "target": str(target)}
    header = _header(text)
    if not text.strip():
        return {**base, "ok": False, "error": "脚本是空的"}

    if target.exists() and not force:
        if on_conflict == "rename":
            was = song
            song = _free_name(root, song)
            song_dir, group = root / song, root / song / GROUP
            target = group / "score.jp"
            base = {**base, "song": song, "group": str(group), "target": str(target),
                    "renamedFrom": was}
        elif on_conflict == "overwrite":
            force = True
        else:
            # conflict 给前端一个机器可读的标记：它可以回头问用户要覆盖还是改名
            return {**base, "ok": True, "conflict": True,
                    "skipped": "已有 固定调简谱/score.jp；要覆盖请加 --force，或换个歌名"}

    if dry_run:
        return {**base, "ok": True, "dryRun": True, "existed": target.exists(),
                **header, "overwrite": target.exists() and force}
    if not node_available():
        return {**base, "ok": False, "error": "没有 node；简谱排版需要 Node 18+（可用 JIANPU_NODE 指定路径）"}
    if not CLI.is_file():
        return {**base, "ok": False, "error": f"缺 CLI：{CLI}（先 npm run build / 更新代码）"}

    group.mkdir(parents=True, exist_ok=True)
    backup = None
    if target.exists():
        stamp = time.strftime("%Y%m%d-%H%M%S")
        backup = target.with_name(f"score.jp.bak-{stamp}")
        shutil.copy2(target, backup)
        _remove_generated(group)
    target.write_text(text, encoding="utf-8")

    r = subprocess.run([node_bin(), str(CLI), str(target), "-f", "svg,png,pdf,je"],
                       cwd=str(SHEET2JP), capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=300)
    log = ((r.stdout or "") + (r.stderr or "")).strip()
    if r.returncode != 0:
        # 失败时把旧 score.jp 放回去：新脚本留着也没用，反而让网页打开一份排不出的谱
        if backup:
            try:
                shutil.copy2(backup, target)
            except OSError:
                pass
        return {**base, "ok": False, "backup": str(backup) if backup else None,
                "error": f"CLI 失败（退出码 {r.returncode}）：{log[-300:] or '无输出'}"}

    # 只在原本没有 result.json 时补最小元数据：曲库卡片优先用它当标题/歌手。
    # 真跑过转写的歌已经有完整 result.json，绝不覆盖。
    rj = song_dir / "result.json"
    wrote_result = False
    if not rj.exists() and (header["title"] or header["artist"]):
        try:
            rj.write_text(json.dumps({"title": header["title"], "artist": header["artist"]},
                                     ensure_ascii=False, indent=1), encoding="utf-8")
            wrote_result = True
        except OSError:
            pass

    files = sorted(p.name for p in group.iterdir()
                   if p.suffix.lower() in (".svg", ".png", ".pdf"))
    # 同一页有 svg/png/pdf 三份：页数按文件名去重，别把 2 页报成 6 个
    page_ids = set()
    for n in files:
        m = re.fullmatch(r"score(?:-(\d+))?\.(?:svg|png|pdf)", n)
        if m:
            page_ids.add(int(m.group(1) or 0))

    # report.json：真转写过的组已有完整报告，绝不覆盖；导入组补一份最小统计，
    # 卡片/歌曲页才有「调性 / 小节 / 音符」。字段都来自 CLI 输出与脚本头，不猜。
    stats = _summary(log)
    wrote_report = False
    rp = group / "report.json"
    if not rp.exists() and stats:
        meta = dict(stats)
        if header.get("key"):
            meta["key"] = header["key"]
        try:
            rp.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
            wrote_report = True
        except OSError:
            pass

    return {**base, "ok": True, "pages": len(page_ids), "files": files,
            "je": (group / "score.je.txt").is_file(),
            "backup": str(backup) if backup else None,
            "resultJson": wrote_result, "reportJson": wrote_report,
            "stats": stats, "log": log[-1200:]}


def import_one(script: Path, root: Path, force: bool = False,
               dry_run: bool = False, name: str = "", on_conflict: str = "skip") -> dict:
    script = script.resolve()
    root = root.resolve()
    song = song_of(script, root, name)
    try:
        text = script.read_text(encoding="utf-8-sig")
    except OSError as e:
        group = root / song / GROUP
        return {"source": str(script), "song": song, "group": str(group),
                "target": str(group / "score.jp"), "ok": False,
                "error": f"读不了脚本：{e}"}
    return _install(text, root, song, force=force, dry_run=dry_run,
                    source=str(script), on_conflict=on_conflict)


def import_text(text: str, root: Path, force: bool = False, name: str = "",
                on_conflict: str = "skip") -> dict:
    """网页里粘贴的脚本文本直接导入：不经过盘上文件，歌名先看显式名，再看脚本头 H.title，
    都没有就按时间戳命名（粘贴来的东西常常没填标题）。换行统一成 \\n，免得 CRLF 进盘上文件。"""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    header = _header(text)
    song = _safe_name(name or header.get("title")
                      or f"粘贴导入-{time.strftime('%Y%m%d-%H%M%S')}")
    return _install(text, root, song, force=force, dry_run=False, source="",
                    on_conflict=on_conflict)



def import_paths(paths: list[str], root: Path, force: bool = False,
                 dry_run: bool = False, name: str = "", root_entries=(),
                 on_conflict: str = "skip") -> dict:
    scripts: list[Path] = []
    for raw in paths:
        p = Path(raw).expanduser()
        if not p.exists():
            return {"ok": False, "error": f"路径不存在：{p}", "results": []}
        scripts.extend(discover(p, root_entries))
    # 同一首歌可能同时有原始 .jpfun 与已导入的 固定调简谱/score.jp（目录递归时都会撞见）：
    # 按目标路径去重，优先原始脚本（stem != score），其次层级更浅的那份。
    picked: dict[str, Path] = {}
    for p in scripts:
        song = song_of(p, root, name if (name and len(scripts) == 1) else "")
        key = str((root / song / GROUP / "score.jp").resolve())
        rank = (p.stem.lower() == "score", len(p.parts))
        old = picked.get(key)
        if old is None or rank < (old.stem.lower() == "score", len(old.parts)):
            picked[key] = p
    uniq = list(picked.values())
    if not uniq:
        return {"ok": False, "error": "没有找到 .jp / .jpfun 脚本", "results": []}
    if name and len(uniq) > 1:
        return {"ok": False, "error": "--name 只能配单文件导入", "results": []}
    results = [import_one(p, root, force=force, dry_run=dry_run, name=name,
                          on_conflict=on_conflict) for p in uniq]
    return {"ok": all(r.get("ok") for r in results), "results": results}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="把 .jp / .jpfun 导入产物根，整理成浏览器曲库的标准谱组")
    ap.add_argument("paths", nargs="+", help="脚本文件或目录（可多个）")
    ap.add_argument("--root", default=str(default_root()), help="产物根（默认 %(default)s）")
    ap.add_argument("--force", action="store_true", help="覆盖已有 固定调简谱/score.jp（先备份）")
    ap.add_argument("--dry-run", action="store_true", help="只报告，不写文件")
    ap.add_argument("--name", default="", help="单文件导入时指定歌名")
    ap.add_argument("--on-conflict", choices=("skip", "overwrite", "rename"), default="skip",
                    help="同名谱组已在时：skip 跳过（默认）/ overwrite 备份后覆盖 / rename 另存为 歌名 (N)")
    ap.add_argument("--json", action="store_true", help="最后多打一行 JSON")
    a = ap.parse_args(argv)

    res = import_paths(a.paths, Path(a.root), force=a.force, dry_run=a.dry_run, name=a.name,
                       on_conflict=a.on_conflict)
    for r in res.get("results", []):
        if not r.get("ok"):
            print(f"✗ {r.get('source')}：{r.get('error')}")
        elif r.get("skipped"):
            print(f"- {r.get('song')}：跳过（{r['skipped']}）")
        elif r.get("dryRun"):
            act = "覆盖" if r.get("overwrite") else "新建"
            print(f"· {r.get('song')}：将{act} {r.get('target')}"
                  + (f"（标题 {r['title']}）" if r.get("title") else ""))
        else:
            print(f"✓ {r.get('song')}：{r.get('pages', 0)} 页"
                  + ("，已补 result.json" if r.get("resultJson") else "")
                  + ("，已补 report.json" if r.get("reportJson") else "")
                  + (f"，旧脚本备份 {Path(r['backup']).name}" if r.get("backup") else ""))
    if not res.get("ok") and res.get("error"):
        print(f"✗ {res['error']}", file=sys.stderr)
    if a.json:
        print(json.dumps(res, ensure_ascii=False))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
