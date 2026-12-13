#!/usr/bin/env python3
"""挑一个**真的能绑上**的本机端口，打印它。

为什么不只看 netstat：Windows 上 Hyper-V / WSL / Docker 会把一段 TCP 端口登记成保留区
（`netsh interface ipv4 show excludedportrange protocol=tcp`，常见 8285–8384），
落在里面的 bind 直接 WinError 10013，而 netstat 里看不到任何监听——看起来"端口空着"却起不来。

用法：python pick_port.py [起始端口]  → 打印第一个 bind 成功的端口；整段都失败则不打印、退出 1。
"""
from __future__ import annotations

import socket
import sys

SPAN = 128  # 往后试多少个：Hyper-V 的一段保留区能有 100 个（见过 8285–8384），40 个不够跨过去


def bindable(port: int) -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def main() -> int:
    try:
        start = int(sys.argv[1]) if len(sys.argv) > 1 else 8317
    except ValueError:
        start = 8317
    for port in range(max(1, start), min(65535, start + SPAN) + 1):
        if bindable(port):
            print(port)
            return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
