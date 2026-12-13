#!/usr/bin/env python3
"""E3：固定授权状态（allowed_roots.txt）迁到 STATE_HOME 的隔离单测。

不启动 HTTP、不写真实仓库 / 曲库：每个用例用临时目录当 STATE_HOME 与旧位置，
只调 server 里的纯文件函数。运行：cd score-browser && python test_state_home_e3.py
"""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import paths_config as pc
import server


class _Tmp(unittest.TestCase):
    def setUp(self):
        self._dirs: list[Path] = []

    def tmp(self, name: str = "d") -> Path:
        d = Path(tempfile.mkdtemp(prefix="e3_"))
        self._dirs.append(d)
        return d / name

    def tearDown(self):
        for d in self._dirs:
            shutil.rmtree(d, ignore_errors=True)


class TestStateHomeLocation(_Tmp, unittest.TestCase):
    def test_fixed_roots_file_lives_in_state_home(self):
        self.assertEqual(server.STATE_HOME, pc.resolve_home(pc.Home.STATE)[0])
        self.assertEqual(server.FIXED_ROOTS_FILE, server.STATE_HOME / "allowed_roots.txt")
        self.assertEqual(server.LEGACY_FIXED_ROOTS_FILE, server.HERE / "allowed_roots.txt")

    def test_windows_state_home_is_localappdata(self):
        with mock.patch.dict(os.environ, {"APPDATA": r"D:\Roaming",
                                          "LOCALAPPDATA": r"D:\Local"}, clear=True):
            got, _ = pc.resolve_home(pc.Home.STATE, platform="win32")
        self.assertEqual(got, Path(r"D:\Local") / pc.APP_DIR_WIN_MAC / "state")


class TestLegacyFallbackAndSeed(_Tmp, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.keep = []
        self.d0 = self.tmp("music0"); self.d0.mkdir(parents=True)
        self.d1 = self.tmp("music1"); self.d1.mkdir(parents=True)
        self.d2 = self.tmp("music2"); self.d2.mkdir(parents=True)
        self.legacy = self.tmp("code") / "allowed_roots.txt"
        self.legacy.parent.mkdir(parents=True)
        self.legacy.write_text(
            "# 旧位置\n; 注释\n"
            f"{self.d0}\n{self.d1}\n{self.d1.parent / 'not-here'}\n",
            encoding="utf-8", newline="\n")
        self.new = self.tmp("state") / "allowed_roots.txt"    # 父目录故意不存在
        for attr, val in (("FIXED_ROOTS_FILE", self.new),
                          ("LEGACY_FIXED_ROOTS_FILE", self.legacy)):
            p = mock.patch.object(server, attr, Path(val))
            self.keep.append(p)
            p.start()
        self.saved_roots = list(server.ALLOWED_STATIC_ROOTS)

    def tearDown(self):
        server.ALLOWED_STATIC_ROOTS[:] = self.saved_roots
        for p in self.keep:
            p.stop()
        super().tearDown()

    def test_read_falls_back_to_legacy_readonly(self):
        st = server.fixed_roots_status()
        self.assertEqual(st["source"], "legacy")
        self.assertEqual(Path(st["activeFile"]), self.legacy)
        self.assertTrue(st["legacyPresent"])
        self.assertFalse(self.new.exists())            # 只读回退：不因为读就建文件
        self.assertEqual([str(p) for p in server.fixed_roots()],
                         [str(self.d0.resolve()), str(self.d1.resolve())])

    def test_first_pin_seeds_new_file_and_keeps_legacy(self):
        before = self.legacy.read_bytes()
        got = server.fixed_add_root(self.d2)
        self.assertEqual(got, str(self.d2.resolve()))
        self.assertEqual(self.legacy.read_bytes(), before)     # 旧文件一字未动
        text = self.new.read_text(encoding="utf-8")
        self.assertIn(str(self.d0.resolve()), text)
        self.assertIn(str(self.d1.resolve()), text)
        self.assertIn(str(self.d2.resolve()), text)
        self.assertEqual(text.count(str(self.d2.resolve())), 1)
        self.assertEqual(server.fixed_roots_status()["source"], "state")
        self.assertEqual(len(server.fixed_roots()), 3)

    def test_pin_is_idempotent(self):
        self.assertTrue(server.fixed_add_root(self.d2))
        self.assertTrue(server.fixed_add_root(self.d2))
        self.assertEqual(self.new.read_text(encoding="utf-8").count(str(self.d2.resolve())), 1)

    def test_unpin_on_legacy_only_materializes_new_without_touching_source(self):
        before = self.legacy.read_bytes()
        self.assertTrue(server.fixed_remove_root(self.d0))
        self.assertEqual(self.legacy.read_bytes(), before)
        text = self.new.read_text(encoding="utf-8")
        self.assertNotIn(str(self.d0.resolve()), text)
        self.assertIn(str(self.d1.resolve()), text)
        self.assertEqual([str(p) for p in server.fixed_roots()], [str(self.d1.resolve())])

    def test_unpin_unknown_returns_false_without_writing(self):
        self.assertFalse(server.fixed_remove_root(self.d2))
        self.assertFalse(self.new.exists())

    def test_write_failure_leaves_legacy_and_still_reads(self):
        broken = self.tmp("blocked") / "allowed_roots.txt"
        broken.parent.write_text("我是文件不是目录", encoding="utf-8")
        before = self.legacy.read_bytes()
        with mock.patch.object(server, "FIXED_ROOTS_FILE", broken):
            self.assertEqual(server.fixed_add_root(self.d2), "")
            self.assertFalse(broken.exists())
            self.assertEqual(self.legacy.read_bytes(), before)
            self.assertEqual(server.fixed_roots_status()["source"], "legacy")
            self.assertEqual(len(server.fixed_roots()), 2)

    def test_status_reports_stale_legacy_after_migration(self):
        server.fixed_add_root(self.d2)
        st = server.fixed_roots_status()
        self.assertEqual(st["source"], "state")
        self.assertTrue(st["legacyPresent"])           # 旧文件还在，但已不生效
        self.assertIn("allowed_roots.txt", st["legacyFile"])

    # ---- 评审补充：读失败 / 原子写 / 已有条目也要迁移 --------------------------
    def test_unreadable_legacy_aborts_migration_without_creating_file(self):
        real = server._read_fixed_text
        legacy_key = server._fixed_key(self.legacy)

        def fake(path):
            if server._fixed_key(path) == legacy_key:
                return None            # 模拟「文件存在但读不了」
            return real(path)

        with mock.patch.object(server, "_read_fixed_text", side_effect=fake):
            self.assertEqual(server.fixed_add_root(self.d2), "")
        self.assertFalse(self.new.exists(), "读不到旧文件时不得创建新文件")
        self.assertIn(str(self.d0), self.legacy.read_text(encoding="utf-8"))
        # 之后恢复可读：旧授权照常生效，没有丢
        self.assertEqual(len(server.fixed_roots()), 2)

    def test_atomic_replace_failure_keeps_legacy_and_cleans_temp(self):
        before = self.legacy.read_bytes()
        with mock.patch.object(server.os, "replace", side_effect=OSError("磁盘满")):
            self.assertEqual(server.fixed_add_root(self.d2), "")
        self.assertFalse(self.new.exists())
        self.assertEqual(self.legacy.read_bytes(), before)
        leftovers = list(self.new.parent.glob(".allowed_roots.*.tmp")) if self.new.parent.exists() else []
        self.assertEqual(leftovers, [], f"临时文件没清掉：{leftovers}")

    def test_pin_existing_entry_still_migrates(self):
        # 要固定的目录本来就在旧文件里：仍然应该完成迁移，而不是停在旧位置
        self.assertEqual(server.fixed_add_root(self.d0), str(self.d0.resolve()))
        self.assertTrue(self.new.exists())
        text = self.new.read_text(encoding="utf-8")
        self.assertIn(str(self.d0.resolve()), text)
        self.assertIn(str(self.d1.resolve()), text)
        self.assertEqual(text.count(str(self.d0.resolve())), 1)

    def test_unreadable_state_blocks_remove_without_touching_files(self):
        server.fixed_add_root(self.d2)                 # 先迁到新位置
        before_new = self.new.read_bytes()
        real = server._read_fixed_text

        def fake(path):
            if server._fixed_key(path) == server._fixed_key(server.FIXED_ROOTS_FILE):
                return None
            return real(path)

        with mock.patch.object(server, "_read_fixed_text", side_effect=fake):
            self.assertFalse(server.fixed_remove_root(self.d0))
        self.assertEqual(self.new.read_bytes(), before_new)


class TestRuntimeStateLocation(unittest.TestCase):
    """E3：.port / 重启日志是运行时状态，必须落 RUNTIME_HOME，不写代码目录。"""

    def test_port_and_restart_log_paths(self):
        runtime, _ = pc.resolve_home(pc.Home.RUNTIME)
        self.assertEqual(server.RUNTIME_HOME, runtime)
        self.assertEqual(server.PORT_FILE, runtime / ".port")
        self.assertEqual(server.RESTART_LOG, runtime / "server.log")
        self.assertEqual(server.LEGACY_PORT_FILE, server.HERE / ".port")

    def test_runtime_home_respects_env_override(self):
        env = {"JIANPU_RUNTIME_HOME": r"D:\rt", "APPDATA": r"D:\Roaming",
               "LOCALAPPDATA": r"D:\Local"}
        with mock.patch.dict(os.environ, env, clear=True):
            got, info = pc.resolve_home(pc.Home.RUNTIME, platform="win32")
        self.assertEqual(got, Path(r"D:\rt"))
        self.assertIn("JIANPU_RUNTIME_HOME", info["source"])


class TestEffectiveDataRootHereOnly(_Tmp, unittest.TestCase):
    """回归：不传 legacy_ai_root、只给 here 时也能推导（参数名遮蔽同名函数的 bug）。"""

    def test_here_only_derives_legacy_ai_root(self):
        here = Path("/srv/ai/tools/jianpu-craft/score-browser")
        env = {"SHEET2JP_AI_ROOT": "/srv/ai", "HOME": str(self.tmp("home")),
               "XDG_STATE_HOME": str(self.tmp("st")), "XDG_CONFIG_HOME": str(self.tmp("cfg")),
               "XDG_DATA_HOME": str(self.tmp("data")), "XDG_CACHE_HOME": str(self.tmp("cache"))}
        with mock.patch.dict(os.environ, env, clear=True):
            root, info = pc.effective_data_root(here=here, platform="linux")
        self.assertEqual(info["source"], "legacy")
        self.assertEqual(root, Path("/srv/ai/outputs/audio/sheetsage2"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
