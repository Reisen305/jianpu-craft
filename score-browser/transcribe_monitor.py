#!/usr/bin/env python3
"""转写序列监测（开发者用，只读）。

不改动队列、不改任务状态：只采样 queue-*.json / job-*.log，把
“状态变化 + 心跳”追加到 transcribe-logs/monitor-events.jsonl，
并通过 snapshot() 给 server.py 的 /api/transcribe/monitor 提供数据。

也可以独立跑：
    python transcribe_monitor.py --root /path/to/outputs/audio/sheetsage2 --once
    python transcribe_monitor.py --watch 5 --record
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_ROOT = Path(os.environ.get("SHEETSAGE2_OUT_ROOT")
                    or HERE.parent.parent.parent / "outputs" / "audio" / "sheetsage2")
CURRENT_OS_KEY = "win" if sys.platform == "win32" else "posix"


def _iso(ts) -> str | None:
    if not isinstance(ts, (int, float)) or ts <= 0:
        return None
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts))


def _decode_tail(raw: bytes) -> str:
    """和 server.read_job_log 同一套按行 utf-8 → gbk 回退，避免中文日志花屏。"""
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


def process_identity(pid: int) -> dict:
    """尽力记录 pid 的真实身份：命令 / 镜像路径 / 进程启动时间。

    目的不是判活而是留证据：Windows 上 pid 复用时，启动时间和镜像名会变。
    拿不到细节也只标 unknown，不假装知道。
    """
    if not pid:
        return {"alive": False, "source": "none"}
    if sys.platform == "win32":
        return _win_identity(int(pid))
    if sys.platform.startswith("linux"):
        return _linux_identity(int(pid))
    return {"alive": None, "source": "unsupported", "pid": pid}


def _linux_identity(pid: int) -> dict:
    out: dict = {"alive": False, "source": "proc", "pid": pid}
    try:
        raw = Path(f"/proc/{pid}/cmdline").read_bytes()
        out["alive"] = True
        out["cmd"] = raw.replace(b"\x00", b" ").decode("utf-8", "replace").strip()[:400]
    except OSError:
        return out
    try:
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8")
        ticks = int(stat.rsplit(")", 1)[1].split()[19])  # field 22 = starttime
        boot = None
        for line in Path("/proc/stat").read_text(encoding="utf-8").splitlines():
            if line.startswith("btime "):
                boot = int(line.split()[1])
                break
        if boot:
            out["started_at"] = _iso(boot + ticks / os.sysconf("SC_CLK_TCK"))
        out["start_ticks"] = ticks
    except (OSError, ValueError, IndexError):
        pass
    return out


def _win_identity(pid: int) -> dict:
    out: dict = {"alive": False, "source": "win32", "pid": pid}
    try:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        k32.OpenProcess.restype = wintypes.HANDLE
        h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return out
        out["alive"] = True
        try:
            k32.QueryFullProcessImageNameW.argtypes = [
                wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                ctypes.POINTER(wintypes.DWORD)]
            k32.QueryFullProcessImageNameW.restype = wintypes.BOOL
            buf = ctypes.create_unicode_buffer(1024)
            size = wintypes.DWORD(len(buf))
            if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
                out["image"] = buf.value
        except Exception:
            pass
        try:
            k32.GetProcessTimes.argtypes = [
                wintypes.HANDLE, ctypes.POINTER(wintypes.FILETIME),
                ctypes.POINTER(wintypes.FILETIME), ctypes.POINTER(wintypes.FILETIME),
                ctypes.POINTER(wintypes.FILETIME)]
            created = wintypes.FILETIME()
            other = wintypes.FILETIME()
            if k32.GetProcessTimes(h, ctypes.byref(created), ctypes.byref(other),
                                   ctypes.byref(other), ctypes.byref(other)):
                raw = (created.dwHighDateTime << 32) | created.dwLowDateTime
                out["started_at"] = _iso(raw / 1e7 - 11644473600)
        except Exception:
            pass
        finally:
            k32.CloseHandle(h)
    except Exception as e:
        out["error"] = f"{type(e).__name__}: {e}"[:200]
    return out


class TranscribeMonitor:
    def __init__(self, queue_dir: Path, os_key: str, *, stall_sec: float = 900,
                 heartbeat_sec: float = 60, tail_chars: int = 600, max_events: int = 2000):
        self.queue_dir = Path(queue_dir)
        self.queue_file = self.queue_dir / f"queue-{os_key}.json"
        self.events_path = self.queue_dir / "monitor-events.jsonl"
        self.os_key = os_key
        self.stall_sec = float(stall_sec)
        self.heartbeat_sec = float(heartbeat_sec)
        self.tail_chars = int(tail_chars)
        self.max_events = int(max_events)
        self.cross_os = os_key != CURRENT_OS_KEY
        self._lock = threading.Lock()
        self._started = False
        self._last: dict[str, tuple] = {}
        self._last_hb = 0.0

    # ---- 采样 ----
    def _queue(self) -> dict:
        try:
            data = json.loads(self.queue_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def _log_info(self, jid, now: float) -> dict:
        p = self.queue_dir / f"job-{jid}.log"
        if not p.is_file():
            return {"exists": False, "path": str(p), "idle_sec": None}
        try:
            st = p.stat()
            text = _decode_tail(p.read_bytes()[-8192:])
        except OSError as e:
            return {"exists": True, "path": str(p), "error": str(e)[:200]}
        stamp = None
        for line in reversed(text.splitlines()):
            m = re.match(r"^\[(\d{2}:\d{2}:\d{2})\]", line)
            if m:
                stamp = m.group(1)
                break
        return {
            "exists": True,
            "path": str(p),
            "mtime": _iso(st.st_mtime),
            "mtime_ts": st.st_mtime,
            "size": st.st_size,
            "idle_sec": round(max(0.0, now - st.st_mtime), 1),
            "last_stamp": stamp,
            "has_output_marker": "产物目录：" in text,
            "tail": text[-self.tail_chars:],
        }

    def _out_info(self, out) -> dict:
        path = str(out or "")
        if not path:
            return {"path": "", "checked": False}
        if self.cross_os:
            return {"path": path, "checked": False, "note": "cross-os path, not checked"}
        p = Path(path)
        if not p.exists():
            return {"path": path, "checked": True, "exists": False}
        try:
            entries = list(p.iterdir()) if p.is_dir() else []
        except OSError as e:
            return {"path": path, "checked": True, "exists": True, "error": str(e)[:200]}
        return {"path": path, "checked": True, "exists": True,
                "nonempty": bool(entries), "entries": len(entries)}

    def _identity(self, pid):
        if not pid:
            return None
        if self.cross_os:
            return {"alive": None, "source": "cross-os", "pid": pid,
                    "note": "pid belongs to the other OS; not checked here"}
        try:
            return process_identity(int(pid))
        except (TypeError, ValueError):
            return {"alive": None, "source": "bad-pid", "pid": str(pid)}

    def snapshot(self, *, events_limit: int = 50) -> dict:
        now = time.time()
        data = self._queue()
        records = data.get("jobs") if isinstance(data.get("jobs"), list) else []
        jobs = []
        for r in records:
            if not isinstance(r, dict):
                continue
            jid = r.get("id")
            log = self._log_info(jid, now)
            idle = log.get("idle_sec")
            status = r.get("status") or ""
            # 已结束任务的 pid 早就不属于它了，别去读本机 /proc 制造误导。
            proc = self._identity(r.get("pid")) if status in ("running", "interrupted") else None
            stuck = status == "running" and (
                (idle is not None and idle > self.stall_sec)
                or (proc and proc.get("alive") is False)
            )
            jobs.append({
                "id": jid,
                "status": status,
                "attempts": r.get("attempts", 0),
                "audio": r.get("audio", ""),
                "kind": r.get("kind") or "transcribe",
                "rc": r.get("rc"),
                "reason": r.get("reason") or "",
                "pid": r.get("pid"),
                "process": proc,
                "created": _iso(r.get("created")),
                "started": _iso(r.get("started")),
                "finished": _iso(r.get("finished")),
                "log": log,
                "out": self._out_info(r.get("out")),
                "idle_sec": idle,
                "suspect_stall": bool(stuck),
            })
        active = [j for j in jobs if j["status"] in ("running", "queued")]
        qstat = None
        try:
            qstat = self.queue_file.stat()
        except OSError:
            pass
        counts: dict[str, int] = {}
        for j in jobs:
            counts[j["status"]] = counts.get(j["status"], 0) + 1
        return {
            "at": _iso(now),
            "queue_file": str(self.queue_file),
            "queue_mtime": _iso(qstat.st_mtime) if qstat else None,
            "os_key": self.os_key,
            "cross_os": self.cross_os,
            "stall_sec": self.stall_sec,
            "event_file": str(self.events_path),
            "summary": {
                "total": len(jobs),
                "active": len(active),
                "counts": counts,
                "stuck_ids": [j["id"] for j in jobs if j["suspect_stall"]],
            },
            "jobs": jobs,
            "events": self.read_events(events_limit) if events_limit else [],
        }

    # ---- 事件流水 ----
    def read_events(self, limit: int = 50) -> list[dict]:
        try:
            lines = self.events_path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return []
        out = []
        for line in reversed(lines):
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                continue
            if len(out) >= limit:
                break
        out.reverse()
        return out

    @staticmethod
    def _sig(j: dict) -> tuple:
        return (j["status"], j["attempts"], (j["log"] or {}).get("mtime_ts"),
                j["pid"], j["reason"], j["rc"], str(j["out"].get("path")))

    def _event(self, etype: str, j: dict | None = None, **extra) -> dict:
        ev = {"at": _iso(time.time()), "type": etype}
        if j:
            ev.update({
                "id": j.get("id"), "status": j.get("status"),
                "attempts": j.get("attempts"), "pid": j.get("pid"),
                "process": j.get("process"), "idle_sec": j.get("idle_sec"),
                "log_mtime": (j.get("log") or {}).get("mtime"),
                "reason": j.get("reason") or "",
                "suspect_stall": j.get("suspect_stall", False),
            })
        ev.update(extra)
        return ev

    def _append(self, events: list[dict]) -> None:
        if not events:
            return
        try:
            self.queue_dir.mkdir(parents=True, exist_ok=True)
            with self.events_path.open("a", encoding="utf-8") as fh:
                for ev in events:
                    fh.write(json.dumps(ev, ensure_ascii=False) + "\n")
        except OSError as e:
            print(f"[monitor] event write failed: {e}", file=sys.stderr, flush=True)

    def _trim(self) -> None:
        try:
            lines = self.events_path.read_text(encoding="utf-8", errors="replace").splitlines()
            if len(lines) <= self.max_events + 200:
                return
            tmp = self.events_path.with_suffix(".jsonl.tmp")
            tmp.write_text("\n".join(lines[-self.max_events:]) + "\n", encoding="utf-8")
            os.replace(tmp, self.events_path)
        except OSError:
            pass

    def observe(self) -> int:
        """采样一次并写入变化/心跳事件；返回写入条数。"""
        snap = self.snapshot(events_limit=0)
        now = time.time()
        events: list[dict] = []
        with self._lock:
            current = {str(j["id"]): j for j in snap["jobs"] if j.get("id") is not None}
            hb_due = (now - self._last_hb) >= self.heartbeat_sec
            if not self._started:
                self._started = True
                self._last_hb = now
                self._last = {k: self._sig(j) for k, j in current.items()}
                events.append(self._event("monitor_start",
                                          note=f"baseline {len(current)} jobs; cross_os={self.cross_os}"))
            else:
                for key, j in current.items():
                    sig = self._sig(j)
                    prev = self._last.get(key)
                    if prev is None:
                        events.append(self._event("job_seen", j, from_status=None))
                    elif sig != prev:
                        events.append(self._event("state", j, from_status=prev[0]))
                    elif hb_due and j["status"] == "running":
                        events.append(self._event("heartbeat", j))
                    self._last[key] = sig
                for key in list(self._last):
                    if key not in current:
                        events.append(self._event("job_gone", {"id": key}, from_status="unknown"))
                        del self._last[key]
                if hb_due:
                    self._last_hb = now
            self._append(events)
            self._trim()
        return len(events)


def _short(s: str, n: int = 64) -> str:
    s = str(s or "").replace("\n", " ")
    return s if len(s) <= n else s[:n - 1] + "…"


def _text(snap: dict) -> str:
    sm = snap["summary"]
    lines = [
        f"{snap['at']}  queue={snap['queue_file']}  mtime={snap['queue_mtime']}",
        f"os={snap['os_key']} cross_os={snap['cross_os']} stall_sec={snap['stall_sec']} "
        f"total={sm['total']} active={sm['active']} stuck={sm['stuck_ids']}",
        f"{'ID':>4} {'STATUS':<10} {'ATT':>3} {'IDLE':>8} {'PID':>7} "
        f"{'PROC':<28} {'LOG':<6} {'OUT':<8} AUDIO",
    ]
    for j in snap["jobs"]:
        proc = j.get("process") or {}
        image = _short(proc.get("image") or proc.get("cmd") or proc.get("source") or "-", 28)
        log = j["log"]
        lines.append(
            f"{str(j['id']):>4} {j['status']:<10} {j['attempts']:>3} "
            f"{str(j['idle_sec']):>8} {str(j['pid'] or '-'):>7} {image:<28} "
            f"{'yes' if log.get('has_output_marker') else '-':<6} "
            f"{'ok' if j['out'].get('nonempty') else '-':<8} {_short(j['audio'], 52)}"
        )
    lines.append(f"events ({len(snap['events'])}):")
    for ev in snap["events"][-10:]:
        p = ev.get("process") or {}
        lines.append(
            f"  {ev['at']} {ev['type']:<13} id={ev.get('id')} "
            f"{ev.get('from_status')}→{ev.get('status')} idle={ev.get('idle_sec')} "
            f"pid={ev.get('pid')} proc={_short(p.get('image') or p.get('cmd') or '-', 24)} "
            f"{ev.get('note') or ev.get('reason') or ''}"
        )
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description="转写队列监测（只读采样）")
    ap.add_argument("--root", default=str(DEFAULT_ROOT), help="产物根目录（含 transcribe-logs）")
    ap.add_argument("--os-key", choices=["posix", "win"], default=CURRENT_OS_KEY)
    ap.add_argument("--watch", type=float, default=0, help="间隔秒；0=只跑一次")
    ap.add_argument("--record", action="store_true", help="写入事件流水（默认只读取快照）")
    ap.add_argument("--json", action="store_true", help="输出 JSON 而不是文本表")
    args = ap.parse_args()
    mon = TranscribeMonitor(Path(args.root) / "transcribe-logs", args.os_key)
    first = True
    while True:
        if args.record:
            mon.observe()
        snap = mon.snapshot()
        if not first and not args.json:
            print("-" * 100)
        print(json.dumps(snap, ensure_ascii=False, indent=2) if args.json else _text(snap))
        first = False
        if args.watch <= 0:
            break
        time.sleep(args.watch)


if __name__ == "__main__":
    main()
