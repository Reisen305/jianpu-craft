#!/usr/bin/env python3
"""原生文件选择适配层 —— 在服务端本机桌面会话打开 OS 文件 / 目录选择对话框。

信任边界：浏览器只能“请求打开对话框”，不能提供所选路径。最终路径来自用户在操作系统
对话框里的真实选择；本模块不接收任何由 HTTP / 浏览器传入的路径。无桌面会话、无可用后端、
用户取消、超时或出错时都明确返回 None（或抛 PickerBusy），调用方据此保持根外拒绝，
绝不降级成相信浏览器传来的路径。

当前后端：
- Linux 桌面会话下的 zenity / kdialog 子进程（argv 用数组 + shell=False）；
- Windows 桌面会话下的 `pick_windows.ps1`（WinForms 的 OpenFileDialog / FolderBrowserDialog，
  默认走 Vista 风格的系统对话框）。PowerShell 子进程把所选路径写进服务端预建的临时文件（UTF-8），
  经文件而不是 stdout 回传，避开控制台代码页把日文/中文路径写坏。

标题等参数是服务端固定文案，没有用户输入拼进命令行。macOS 原生后端留待真实平台专项；
在没有可用后端的平台上 available() 为 False，调用方返回明确的“不可用”，而不是假装支持。
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path

_PICK_TIMEOUT = 300.0  # 单个对话框最长等待；超时杀掉子进程，避免卡住的选择长期占锁
_LOCK = threading.Lock()  # 同一时刻只允许一个模态选择对话框
_PS_SCRIPT = Path(__file__).resolve().with_name("pick_windows.ps1")

# 测试注入点：非 None 时用它替代真实子进程（签名 (backend: str, argv: list[str]) ->
# str | None | PickOutcome）。仅隔离测试用，生产路径始终为 None，走真实 OS 对话框。
_RUNNER = None


class PickerBusy(RuntimeError):
    """已有一个选择对话框打开（非阻塞获取锁失败）。"""


class PickerError(RuntimeError):
    """对话框后端超时 / 不可用 / 全部后端失败（区别于用户主动取消）。"""

    def __init__(self, message: str, *, timeout: bool = False, unavailable: bool = False):
        super().__init__(message)
        self.timeout = timeout
        self.unavailable = unavailable


@dataclass
class PickOutcome:
    """一次选择的结构化结果。status: ok | cancelled | timeout | error | unavailable。"""

    status: str
    path: str | None = None
    message: str = ""

    @property
    def ok(self) -> bool:
        return self.status == "ok"


def _has_desktop_session() -> bool:
    if sys.platform == "win32":
        # SESSIONNAME（Console / RDP-Tcp#n）只在交互式登录会话里有；服务态进程没有。
        return bool(os.environ.get("SESSIONNAME"))
    if not sys.platform.startswith("linux"):
        return False
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _windows_shell() -> str:
    """Windows 上可用的 PowerShell 解释器（优先 5.1 的 powershell.exe，WinForms 全都在）。"""
    for name in ("powershell.exe", "pwsh.exe", "powershell", "pwsh"):
        found = shutil.which(name)
        if found:
            return found
    return ""


def _backends() -> list[str]:
    """可用后端（按优先级）。zenity 优先；kdialog 仅在前者缺失，或启动/显示/后端故障时兜底。
    注意：zenity 正常弹出后被用户取消不算“后端故障”，不会因此再弹 kdialog。"""
    if not _has_desktop_session():
        return []
    if sys.platform == "win32":
        return ["ps"] if (_windows_shell() and _PS_SCRIPT.is_file()) else []
    return [name for name in ("zenity", "kdialog") if shutil.which(name)]


def available() -> bool:
    """当前进程是否处在可弹出原生对话框的本机交互桌面会话中。"""
    return bool(_backends())


def _argv(backend: str, kind: str, title: str) -> list[str]:
    if backend == "ps":
        # 结果走服务端预建的临时文件：路径里有日文/中文时不受控制台代码页影响。
        fd, out = tempfile.mkstemp(prefix="jp-pick-", suffix=".txt")
        os.close(fd)
        return [_windows_shell(), "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass",
                "-File", str(_PS_SCRIPT), "-Kind", kind, "-Title", title, "-Out", out]
    if backend == "zenity":
        argv = ["zenity", "--file-selection", "--title", title]
        if kind == "dir":
            argv.append("--directory")
        return argv
    if kind == "dir":  # kdialog
        return ["kdialog", "--getexistingdirectory", ".", "--title", title]
    return ["kdialog", "--getopenfilename", ".", "--title", title]


def _classify(proc) -> PickOutcome:
    """把真实子进程结果归类为 ok / cancelled / timeout / error。

    退出码用白名单：0 成功、1 用户取消/关闭、5 超时；其余非零（zenity 2 通用错误、
    3 参数无法识别、4 文件错误、显示服务连不上等）一律是后端错误，可触发下一后端兜底，
    不能误判成用户取消而跳过 kdialog。"""
    code = proc.returncode
    out = (getattr(proc, "stdout", "") or "").strip()
    err_raw = (getattr(proc, "stderr", "") or "").strip()
    err = err_raw.lower()
    if code == 0 and out:
        return PickOutcome("ok", path=out)
    if code == 5:  # zenity 超时退出码（若以后给 zenity 加 --timeout）
        return PickOutcome("timeout", message="选择对话框超时")
    if code == 1:  # zenity / kdialog 用户取消或关闭
        return PickOutcome("cancelled")
    detail = err_raw[:120] or f"exit {code}"
    if any(k in err for k in ("cannot open display", "could not connect to display",
                             "no protocol specified", "wayland display")):
        detail = f"显示服务不可用：{detail}"
    return PickOutcome("error", message=f"对话框后端不可用：{detail}")


def _read_ps_out(argv: list[str]) -> str:
    """读回 PowerShell 后端写的结果文件（UTF-8，可能带 BOM），读完删掉。"""
    try:
        i = argv.index("-Out")
        out = Path(argv[i + 1])
    except (ValueError, IndexError):
        return ""
    try:
        text = out.read_text(encoding="utf-8-sig").strip()
    except OSError:
        return ""
    finally:
        try:
            out.unlink()
        except OSError:
            pass
    return text


def _run_one(backend: str, argv: list[str]) -> PickOutcome:
    if _RUNNER is not None:  # 测试注入：str=成功路径，None=取消，PickOutcome=显式结果
        try:
            result = _RUNNER(backend, argv)
        except PickerError as e:
            return PickOutcome("timeout" if e.timeout else "error", message=str(e))
        except Exception:
            return PickOutcome("error", message="注入后端异常")
        if isinstance(result, PickOutcome):
            return result
        if isinstance(result, str) and result:
            return PickOutcome("ok", path=result)
        return PickOutcome("cancelled")
    if backend == "ps":
        # 退出码由 pick_windows.ps1 定义：0 选中、1 取消/关闭、2 后端错误。
        try:
            proc = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8",
                                  errors="replace", timeout=_PICK_TIMEOUT, check=False)
        except subprocess.TimeoutExpired:
            return PickOutcome("timeout", message="选择对话框超时（长时间无响应）")
        except OSError:
            return PickOutcome("error", message="PowerShell 无法启动")
        path = _read_ps_out(argv)
        if proc.returncode == 0 and path:
            return PickOutcome("ok", path=path)
        if proc.returncode == 0:
            return PickOutcome("cancelled")
        if proc.returncode == 1:
            return PickOutcome("cancelled")
        detail = (proc.stderr or proc.stdout or "").strip().splitlines()
        return PickOutcome("error", message=f"对话框后端不可用：{detail[-1][:120] if detail else proc.returncode}")
    try:
        proc = subprocess.run(argv, capture_output=True, text=True,
                              timeout=_PICK_TIMEOUT, check=False)
    except subprocess.TimeoutExpired:
        return PickOutcome("timeout", message="选择对话框超时（长时间无响应）")
    except OSError:
        return PickOutcome("error", message=f"{backend} 无法启动")
    return _classify(proc)


def _pick(kind: str, title: str) -> PickOutcome:
    if kind not in ("file", "dir"):
        return PickOutcome("error", message="非法选择类型")
    if not _LOCK.acquire(blocking=False):
        raise PickerBusy("已有一个选择对话框打开，请先完成或关闭它")
    try:
        backends = _backends()
        if not backends:
            return PickOutcome("unavailable",
                                message="无可用原生选择后端（需要交互桌面与 zenity 或 kdialog）")
        last_err = ""
        for backend in backends:
            outcome = _run_one(backend, _argv(backend, kind, title))
            # 成功、用户主动取消、超时：都不再尝试下一个后端（取消/超时不应再弹第二个框）。
            if outcome.status in ("ok", "cancelled", "timeout"):
                return outcome
            last_err = outcome.message or f"{backend} 失败"
            # status == "error"：该后端启动 / 显示 / 后端故障，尝试下一个后端兜底。
        return PickOutcome("error", message=f"所有对话框后端均失败：{last_err}")
    finally:
        _LOCK.release()


def pick_file(*, title: str = "选择文件") -> PickOutcome:
    """弹出“选择文件”对话框；返回 PickOutcome（ok 时带 path）。"""
    return _pick("file", title)


def pick_dir(*, title: str = "选择目录") -> PickOutcome:
    """弹出“选择目录”对话框；返回 PickOutcome（ok 时带 path）。"""
    return _pick("dir", title)
