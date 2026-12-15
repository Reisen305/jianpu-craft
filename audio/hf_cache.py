"""Hugging Face 缓存探测：权重已在本地时，别再让每次转写都去 Hub 校验一遍。

`pipeline.model_folder` 对 repo id 会调 `hf_hub_download` + `snapshot_download`，
即使文件一个字节都没变，也要逐个发 HEAD 拿 etag。实测 Windows 上 HF_HOME 在 J:
盘、网络一般时，这一趟就要 30 秒上下（60 秒片段：87.5s → 53.6s，产物逐字节相同）。

只在默认 SheetSage2-Refined 的 snapshot 已经落盘时打开 `HF_HUB_OFFLINE`：
首次运行、换了别的 repo、或显式给了本地模型目录时都不动，照常联网/照常读盘。
"""

from __future__ import annotations

import os

REPO = "anime-song/SheetSage2-Refined"


def maybe_offline(model: str | None) -> None:
    """当 ``model`` 是默认 repo（或没给，取默认）且本地有快照时，设 HF_HUB_OFFLINE=1。"""

    if model and (os.path.isdir(model) or model != REPO):
        return
    home = os.environ.get("HF_HOME") or os.path.expanduser("~/.cache/huggingface")
    hub = os.environ.get("HF_HUB_CACHE") or os.path.join(home, "hub")
    snapshots = os.path.join(hub, "models--" + REPO.replace("/", "--"), "snapshots")
    if os.path.isdir(snapshots):
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
