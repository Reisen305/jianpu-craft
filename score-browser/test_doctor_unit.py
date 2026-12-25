#!/usr/bin/env python3
"""E3：doctor 的隔离单测（在临时 HOME/XDG/APPDATA/LOCALAPPDATA 下跑，不落任何文件）。

「真实机器上零写入」的文件系统快照证明见 test_doctor_readonly.py。
运行：cd score-browser && python test_doctor_unit.py
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import doctor


class _Tmp(unittest.TestCase):
    def setUp(self):
        self._dirs: list[Path] = []

    def tmp(self, name: str = "d") -> Path:
        d = Path(tempfile.mkdtemp(prefix="doc_"))
        self._dirs.append(d)
        return d / name

    def tearDown(self):
        for d in self._dirs:
            shutil.rmtree(d, ignore_errors=True)

    def _isolated_env(self, base: Path) -> dict:
        return {
            "HOME": str(base / "home"), "USERPROFILE": str(base / "home"),
            "APPDATA": str(base / "roam"), "LOCALAPPDATA": str(base / "local"),
            "XDG_CONFIG_HOME": str(base / "cfg"), "XDG_STATE_HOME": str(base / "state"),
            "XDG_DATA_HOME": str(base / "data"), "XDG_CACHE_HOME": str(base / "cache"),
            "HF_HOME": str(base / "hf"), "PATH": os.environ.get("PATH", ""),
        }

    def _snapshot(self, base: Path) -> set:
        return {str(p) for p in base.rglob("*")}


class TestDoctorReadOnly(_Tmp):
    def test_doctor_creates_nothing_and_reports_sections(self):
        base = self.tmp("iso")
        repo = base / "repo"
        repo.mkdir(parents=True)
        env = self._isolated_env(base)
        before = self._snapshot(base)
        with mock.patch.dict(os.environ, env, clear=True), \
             mock.patch.object(doctor, "HERE", repo):
            rep = doctor.build_report(port=65500)
        after = self._snapshot(base)
        self.assertEqual(after, before, "doctor 不应创建任何目录 / 文件")
        names = {it["name"] for it in rep.items}
        self.assertTrue(any("数据根" in n for n in names), names)
        self.assertTrue(any("状态根" in n for n in names), names)
        self.assertTrue(any("固定授权" in n for n in names), names)
        sections = [it["section"] for it in rep.items]
        for want in ("环境与目录", "文件授权（只读）", "运行时", "HuggingFace 边界",
                     "端口与服务", "本机选择后端"):
            self.assertIn(want, sections)
        # 隔离的代码目录里没有旧 allowed_roots.txt：不该报「仍读旧位置」
        self.assertFalse(any("仍读旧位置" in it["name"] for it in rep.items))

    def test_piano2jp_check_valid_and_missing(self):
        base = self.tmp("p2j")
        root = base / "data"
        root.mkdir(parents=True)
        py = base / "venv" / "python"
        py.parent.mkdir(parents=True)
        py.write_text("#!python\n", encoding="utf-8")
        pm = base / "PM2S"
        (pm / "pm2s").mkdir(parents=True)
        env = self._isolated_env(base)
        env.update({"PIANO2JP_PY": str(py), "PIANO2JP_PM2S_REPO": str(pm)})
        mods = b'{"transkun": true, "numpy": true, "mido": true, "pretty_midi": true}\n'
        with mock.patch.dict(os.environ, env, clear=True), \
             mock.patch.object(doctor.subprocess, "run",
                               return_value=subprocess.CompletedProcess([], 0, stdout=mods, stderr=b"")):
            rep = doctor.Report()
            doctor.check_piano2jp(rep, root)
        by_name = {it["name"]: it for it in rep.items}
        self.assertEqual(by_name["纯钢琴 Python 环境"]["status"], "ok")
        self.assertIn("transkun", by_name["纯钢琴 Python 环境"]["detail"])
        self.assertEqual(by_name["纯钢琴 PM2S 仓库"]["status"], "ok")

        # 解释器缺 transkun：只提醒，不判失败
        missing = b'{"transkun": false, "numpy": true, "mido": true, "pretty_midi": true}\n'
        with mock.patch.dict(os.environ, env, clear=True), \
             mock.patch.object(doctor.subprocess, "run",
                               return_value=subprocess.CompletedProcess([], 0, stdout=missing, stderr=b"")):
            rep2 = doctor.Report()
            doctor.check_piano2jp(rep2, root)
        by_name2 = {it["name"]: it for it in rep2.items}
        self.assertEqual(by_name2["纯钢琴 Python 环境"]["status"], "warn")
        self.assertIn("transkun", by_name2["纯钢琴 Python 环境"]["detail"])

        # 只给无效路径：给出明确原因
        bad = dict(env, PIANO2JP_PY=str(base / "missing-python"))
        with mock.patch.dict(os.environ, bad, clear=True):
            rep3 = doctor.Report()
            doctor.check_piano2jp(rep3, root)
        by_name3 = {it["name"]: it for it in rep3.items}
        self.assertEqual(by_name3["纯钢琴 Python 解释器"]["status"], "warn")
        self.assertIn("不存在", by_name3["纯钢琴 Python 解释器"]["detail"])

    def test_port_hint_prefers_runtime_then_legacy(self):
        base = self.tmp("port")
        runtime = base / "rt"
        repo = base / "repo"
        runtime.mkdir(parents=True)
        repo.mkdir(parents=True)
        env = self._isolated_env(base)
        env["JIANPU_RUNTIME_HOME"] = str(runtime)
        with mock.patch.dict(os.environ, env, clear=True), \
             mock.patch.object(doctor, "HERE", repo):
            p, tag = doctor._port_hint_file()
            self.assertEqual((p, tag), (runtime / ".port", "runtime"))   # 都没有 -> 新位置
            (repo / ".port").write_text("8385", encoding="ascii")
            p, tag = doctor._port_hint_file()
            self.assertEqual((p, tag), (repo / ".port", "legacy"))       # 旧位置只读回退
            (runtime / ".port").write_text("8399", encoding="ascii")
            p, tag = doctor._port_hint_file()
            self.assertEqual((p, tag), (runtime / ".port", "runtime"))   # 新位置优先

    def test_doctor_json_exit_code(self):
        base = self.tmp("iso2")
        repo = base / "repo"
        repo.mkdir(parents=True)
        buf = io.StringIO()
        with mock.patch.dict(os.environ, self._isolated_env(base), clear=True), \
             mock.patch.object(doctor, "HERE", repo), \
             contextlib.redirect_stdout(buf):
            rc = doctor.main(["--json", "--port", "65501"])
        data = json.loads(buf.getvalue())
        self.assertIn(data["ok"], (True, False))
        self.assertEqual(rc, 0 if data["ok"] else 1)
        self.assertEqual(set(data["counts"]), {"ok", "warn", "fail", "skip"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
