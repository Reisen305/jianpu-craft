#!/usr/bin/env python3
"""纯钢琴双手谱环境解析（设置文件 > 环境变量 > 自动探测）的隔离单测。"""
from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path

import piano2jp_config as p2j


class TestPiano2jpConfig(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix="p2jcfg_"))

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def _fake_py(self, rel: str) -> Path:
        p = self.base / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("#!python\n", encoding="utf-8")
        return p

    def _fake_pm2s(self, rel: str) -> Path:
        p = self.base / rel
        (p / "pm2s").mkdir(parents=True, exist_ok=True)
        return p

    def test_priority_settings_over_env_and_auto(self):
        py = self._fake_py("py/python.exe")
        pm = self._fake_pm2s("PM2S")
        env_py = self._fake_py("env/python.exe")
        env_pm = self._fake_pm2s("env/PM2S")
        env = {"PIANO2JP_PY": str(env_py), "PIANO2JP_PM2S_REPO": str(env_pm)}
        settings = {"piano2jp_py": str(py), "piano2jp_pm2s_repo": str(pm)}
        res = p2j.resolve_piano2jp(settings=settings, environ=env, platform="linux")
        self.assertEqual(res["py_path"], py)
        self.assertEqual(res["py_source"], "settings")
        self.assertEqual(res["pm2s_repo_path"], pm)
        self.assertEqual(res["pm2s_repo_source"], "settings")
        self.assertTrue(res["ready"])

    def test_env_and_legacy_pm2s_alias(self):
        py = self._fake_py("env/python.exe")
        pm = self._fake_pm2s("env/PM2S")
        res = p2j.resolve_piano2jp({}, {"PIANO2JP_PY": str(py), "PM2S_REPO": str(pm)},
                                  platform="linux")
        self.assertEqual(res["py_path"], py)
        self.assertEqual(res["py_source"], "env")
        self.assertEqual(res["pm2s_repo_path"], pm)
        self.assertEqual(res["pm2s_repo_source"], "env")

    def test_auto_runtime_and_sibling_pm2s(self):
        runtime = self.base / "runtime"
        py = runtime / "piano2jp-venv" / "bin" / "python"
        py.parent.mkdir(parents=True)
        py.write_text("#!python\n", encoding="utf-8")
        # 自动解释器的上级运行时目录里放 PM2S（典型实验布局也是解释器父级附近）
        pm = runtime / "PM2S"
        (pm / "pm2s").mkdir(parents=True)
        res = p2j.resolve_piano2jp({}, {"JIANPU_RUNTIME_HOME": str(runtime)},
                                  platform="linux", runtime_root=runtime)
        self.assertEqual(res["py_path"], py)
        self.assertEqual(res["py_source"], "auto")
        self.assertEqual(res["pm2s_repo_path"], pm)
        self.assertEqual(res["pm2s_repo_source"], "auto")

    def test_invalid_explicit_paths_report_errors(self):
        bad_py = self.base / "missing-python"
        bad_pm = self.base / "no-pm2s"
        bad_pm.mkdir()
        res = p2j.resolve_piano2jp(
            {"piano2jp_py": str(bad_py), "piano2jp_pm2s_repo": str(bad_pm)},
            {}, platform="linux", runtime_root=self.base / "rt")
        self.assertEqual(res["py_source"], "settings")
        self.assertIsNone(res["py_path"])
        self.assertIn("不存在", res["py_error"])
        self.assertIsNone(res["pm2s_repo_path"])
        self.assertIn("pm2s", res["pm2s_repo_error"])
        self.assertFalse(res["ready"])

    def test_update_settings_file_merges_and_validates(self):
        sf = self.base / "data" / ".settings.json"
        sf.parent.mkdir(parents=True)
        sf.write_text(json.dumps({"tifa_rocm": True}), encoding="utf-8")
        py = self._fake_py("py/python.exe")
        pm = self._fake_pm2s("PM2S")
        p2j.update_settings_file(sf, py=str(py))
        p2j.update_settings_file(sf, pm2s_repo=str(pm))
        data = json.loads(sf.read_text(encoding="utf-8"))
        self.assertTrue(data["tifa_rocm"])
        self.assertEqual(data["piano2jp_py"], str(py))
        self.assertEqual(data["piano2jp_pm2s_repo"], str(pm))
        self.assertEqual(p2j.read_settings_file(sf),
                         {"piano2jp_py": str(py), "piano2jp_pm2s_repo": str(pm)})
        with self.assertRaises(ValueError):
            p2j.update_settings_file(sf, pm2s_repo=str(self.base / "not-pm2s"))
        # 校验失败不落盘
        self.assertEqual(json.loads(sf.read_text(encoding="utf-8"))["piano2jp_pm2s_repo"], str(pm))
        p2j.update_settings_file(sf, py="")
        self.assertNotIn("piano2jp_py", json.loads(sf.read_text(encoding="utf-8")))

    def test_describe_lines_ascii(self):
        res = p2j.resolve_piano2jp({}, {}, platform="linux", runtime_root=self.base / "rt")
        lines = p2j.describe_lines(res)
        self.assertIn("py=", lines)
        self.assertIn("pm2s_source=unset", lines)
        self.assertIn("ready=0", lines)


if __name__ == "__main__":
    unittest.main(verbosity=2)