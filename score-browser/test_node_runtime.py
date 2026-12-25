"""node 可执行文件解析回归：网页导入简谱不能只靠 PATH。"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

import import_jp  # noqa: E402
import node_runtime  # noqa: E402


class NodeRuntimeTest(unittest.TestCase):
    def test_env_override(self):
        with tempfile.TemporaryDirectory() as td:
            fake = Path(td) / ("node.exe" if os.name == "nt" else "node")
            fake.write_text("", encoding="utf-8")
            with mock.patch.dict(os.environ, {"JIANPU_NODE": str(fake)}):
                self.assertEqual(node_runtime.node_bin(), str(fake))
                self.assertTrue(node_runtime.node_available())

    def test_falls_back_to_windows_localappdata_when_path_empty(self):
        with tempfile.TemporaryDirectory() as td:
            exe = "node.exe" if os.name == "nt" else "node"
            fake = Path(td) / "nodejs" / exe
            fake.parent.mkdir(parents=True)
            fake.write_text("", encoding="utf-8")
            env = {k: v for k, v in os.environ.items() if k != "JIANPU_NODE"}
            env["LOCALAPPDATA"] = td
            with mock.patch.dict(os.environ, env, clear=True), \
                 mock.patch.object(node_runtime.shutil, "which", return_value=None):
                self.assertEqual(node_runtime.node_bin(), str(fake))
                self.assertTrue(node_runtime.node_available())

    def test_import_invokes_resolved_node_path(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            called = {}

            def fake_run(args, **kwargs):
                called["argv"] = list(args)
                return subprocess.CompletedProcess(args, 0, stdout="1 小节 · 1 音\n", stderr="")

            with mock.patch.object(import_jp, "node_available", return_value=True), \
                 mock.patch.object(import_jp, "node_bin", return_value=r"C:\Tools\nodejs\node.exe"), \
                 mock.patch.object(import_jp.subprocess, "run", side_effect=fake_run):
                res = import_jp._install(
                    "H.title: 节点回归\nH.signature: 1=C 4/4\n1 2 3 4 |\n", root, "节点回归")
            self.assertTrue(res.get("ok"), res)
            self.assertEqual(called["argv"][0], r"C:\Tools\nodejs\node.exe")
            self.assertTrue((root / "节点回归" / "固定调简谱" / "score.jp").is_file())


if __name__ == "__main__":
    unittest.main(verbosity=2)