#!/usr/bin/env python3
"""证明 doctor.py 的「零写入」：跑之前 / 之后对关键目录做文件系统快照并比对。

覆盖用户评审要求的五处：

- 代码目录（仓库根，含 score-browser / audio / sheet2jp，不动 node_modules 也算）
- STATE_HOME（授权状态；跑完不应被创建）
- DATA_HOME（歌曲 / 队列日志；不应新增文件）
- Refined venv（探测子进程不应留 __pycache__）
- HF 缓存（不应下载 / 不应改快照）

快照只记「相对路径 + 类型 + 大小 + mtime_ns」，不读文件内容；不跟随符号链接。
默认把 doctor 当**子进程**跑（与用户实际用法一致），并显式去掉 PYTHONDONTWRITEBYTECODE，
以证明「即使调用方没设，doctor 自己也不会写」。

用法：
    cd score-browser
    python test_doctor_readonly.py            # 快照比对；有写入则退出码 1
    python test_doctor_readonly.py --quick    # 只查代码目录 + STATE_HOME（快）
"""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# 这些目录在真实机器上动辄几万个文件，但它们必须是「只读」的，所以照实扫；
# 跳过 .git（doctor 完全不碰版本库，且扫描代价最大）。
SKIP_DIR_NAMES = {".git"}


def _fingerprint(root: Path) -> dict:
    rows = []
    if not root.exists():
        return {"exists": False, "rows": rows, "count": 0}
    stack = [root]
    while stack:
        cur = stack.pop()
        try:
            entries = list(os.scandir(cur))
        except OSError as e:
            rows.append((str(cur.relative_to(root)), "ERR", str(e), 0))
            continue
        for e in entries:
            try:
                rel = str(Path(e.path).relative_to(root))
                st = e.stat(follow_symlinks=False)
            except OSError:
                continue
            if e.is_dir(follow_symlinks=False):
                if e.name in SKIP_DIR_NAMES:
                    continue
                rows.append((rel, "d", 0, 0))
                stack.append(Path(e.path))
            elif e.is_symlink():
                rows.append((rel, "l", 0, 0))
            else:
                rows.append((rel, "f", st.st_size, st.st_mtime_ns))
    rows.sort()
    return {"exists": True, "rows": rows, "count": len(rows)}


def _digest(fp: dict) -> str:
    h = hashlib.sha256()
    h.update(b"1" if fp["exists"] else b"0")
    for r in fp["rows"]:
        h.update(repr(r).encode("utf-8", "replace"))
    return h.hexdigest()[:16]


def _targets(quick: bool) -> list[tuple[str, Path]]:
    import paths_config as pcfg

    repo = HERE.parent
    state_home, _ = pcfg.resolve_home(pcfg.Home.STATE)
    data_root, _info = pcfg.effective_data_root(here=HERE)
    ai = pcfg.legacy_ai_root(HERE)
    refined = pcfg.legacy_refined_root(ai)
    hub = Path(os.environ.get("HF_HUB_CACHE") or
               ((os.environ.get("HF_HOME") or os.path.expanduser("~/.cache/huggingface")) + "/hub"))
    out = [("代码目录", repo), ("STATE_HOME", state_home)]
    if not quick:
        out += [("DATA_HOME", Path(data_root)), ("Refined venv", refined), ("HF 缓存", hub)]
    return out


def main(argv: list[str]) -> int:
    quick = "--quick" in argv
    targets = _targets(quick)
    print("快照目标：")
    for label, p in targets:
        print(f"  - {label}: {p}")

    before = {}
    for label, p in targets:
        fp = _fingerprint(p)
        before[label] = fp
        print(f"[before] {label}: {'不存在' if not fp['exists'] else str(fp['count']) + ' 项'} "
              f"digest={_digest(fp)}")

    env = dict(os.environ)
    env.pop("PYTHONDONTWRITEBYTECODE", None)   # 故意不设：证明 doctor 自己会关
    env["PYTHONUTF8"] = "1"
    r = subprocess.run([sys.executable, str(HERE / "doctor.py"), "--json"],
                       capture_output=True, cwd=str(HERE), env=env, timeout=600)
    out = (r.stdout or b"").decode("utf-8", "replace")
    err = (r.stderr or b"").decode("utf-8", "replace")
    print(f"[doctor] rc={r.returncode} stdout={len(out)}B stderr={len(err)}B")
    if err.strip():
        print(err.strip()[:1000])

    bad = 0
    for label, p in targets:
        after = _fingerprint(p)
        b, a = before[label], after
        if _digest(a) == _digest(b):
            print(f"[same ] {label}: {a['count']} 项，零变化")
            continue
        bad += 1
        print(f"[DIFF ] {label}: {b['count']} -> {a['count']}")
        old = set(b["rows"])
        new = set(a["rows"])
        for row in sorted(new - old)[:20]:
            print(f"    + {row}")
        for row in sorted(old - new)[:20]:
            print(f"    - {row}")

    print()
    if bad:
        print(f"失败：{bad} 个目录在 doctor 运行前后发生变化（应零写入）")
        return 1
    print("通过：doctor 运行前后所有目标目录零变化")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
