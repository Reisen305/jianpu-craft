#!/usr/bin/env python3
"""paths_config 纯解析层隔离单测（E1a）。

不启动 HTTP、不 import server、不写真实仓库 / 曲库；每个用例用临时目录 +
patch.dict(os.environ, clear=True) 隔离 HOME/XDG/APPDATA/LOCALAPPDATA。
运行：cd score-browser && python3 test_paths_config.py
"""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import paths_config as pc


class _Tmp:
    def setUp(self):
        self._dirs = []

    def tmp(self) -> Path:
        d = Path(tempfile.mkdtemp(prefix="pcfg_"))
        self._dirs.append(d)
        return d

    def tearDown(self):
        for d in self._dirs:
            shutil.rmtree(d, ignore_errors=True)


class TestPlatformAndSourcePath(_Tmp, unittest.TestCase):
    def test_is_windows_platform(self):
        self.assertTrue(pc.is_windows_platform("win32"))
        self.assertFalse(pc.is_windows_platform("linux"))
        self.assertFalse(pc.is_windows_platform("darwin"))
        with mock.patch.object(pc.sys, "platform", "win32"):
            self.assertTrue(pc.is_windows_platform())

    def test_os_key(self):
        self.assertEqual(pc.os_key(True), "win")
        self.assertEqual(pc.os_key(False), "posix")

    def test_select_source_path_dual_columns(self):
        entry = {"posix": "/mnt/music/a.mp3", "win": "D:\\音乐\\a.mp3"}
        self.assertEqual(pc.select_source_path(entry, False), "/mnt/music/a.mp3")
        self.assertEqual(pc.select_source_path(entry, True), "D:\\音乐\\a.mp3")

    def test_select_source_path_legacy_string_and_empty(self):
        # 老版本纯字符串原样返回（不区分平台）
        self.assertEqual(pc.select_source_path("/old/path.mp3", False), "/old/path.mp3")
        self.assertEqual(pc.select_source_path("/old/path.mp3", True), "/old/path.mp3")
        self.assertEqual(pc.select_source_path(None, False), "")
        self.assertEqual(pc.select_source_path("", True), "")
        # dict 但当前栏为空：回退第一个非空值（与 server.source_path 现状一致）
        only_win = {"posix": "", "win": "D:\\x.mp3"}
        self.assertEqual(pc.select_source_path(only_win, False), "D:\\x.mp3")
        self.assertEqual(pc.select_source_path(only_win, True), "D:\\x.mp3")


class TestLinuxHomes(_Tmp, unittest.TestCase):
    def test_xdg_dirs_and_state(self):
        home = self.tmp()
        env = {"HOME": str(home)}  # 不设 XDG_*，走 ~/.config 等默认
        with mock.patch.dict(os.environ, env, clear=True):
            h = pc.default_homes(platform="linux")
        self.assertEqual(h[pc.Home.CONFIG], home / ".config" / "jianpu-craft")
        self.assertEqual(h[pc.Home.STATE], home / ".local" / "state" / "jianpu-craft")
        self.assertEqual(h[pc.Home.DATA], home / ".local" / "share" / "jianpu-craft")
        self.assertEqual(h[pc.Home.CACHE], home / ".cache" / "jianpu-craft")
        self.assertEqual(h[pc.Home.RUNTIME], h[pc.Home.DATA] / "runtime")
        self.assertEqual(h[pc.Home.MODELS], h[pc.Home.DATA] / "models")

    def test_xdg_env_overrides(self):
        home = self.tmp(); cfg = self.tmp(); data = self.tmp()
        state = self.tmp(); cache = self.tmp()
        env = {
            "HOME": str(home),
            "XDG_CONFIG_HOME": str(cfg),
            "XDG_DATA_HOME": str(data),
            "XDG_STATE_HOME": str(state),
            "XDG_CACHE_HOME": str(cache),
        }
        with mock.patch.dict(os.environ, env, clear=True):
            h = pc.default_homes(platform="linux")
        self.assertEqual(h[pc.Home.CONFIG], cfg / "jianpu-craft")
        self.assertEqual(h[pc.Home.DATA], data / "jianpu-craft")
        self.assertEqual(h[pc.Home.STATE], state / "jianpu-craft")
        self.assertEqual(h[pc.Home.CACHE], cache / "jianpu-craft")

    def test_relative_xdg_path_ignored(self):
        # XDG 规范：相对路径无效，回退 HOME 默认
        home = self.tmp()
        env = {"HOME": str(home), "XDG_CONFIG_HOME": "relative/cfg"}
        with mock.patch.dict(os.environ, env, clear=True):
            h = pc.default_homes(platform="linux")
        self.assertEqual(h[pc.Home.CONFIG], home / ".config" / "jianpu-craft")


class TestWindowsHomes(_Tmp, unittest.TestCase):
    def test_appdata_roaming_vs_local(self):
        home = self.tmp(); roaming = self.tmp(); local = self.tmp()
        env = {"HOME": str(home), "APPDATA": str(roaming), "LOCALAPPDATA": str(local)}
        with mock.patch.dict(os.environ, env, clear=True):
            h = pc.default_homes(platform="win32")
        app_r = roaming / "JianpuCraft"
        app_l = local / "JianpuCraft"
        self.assertEqual(h[pc.Home.CONFIG], app_r)                 # 普通偏好可漫游
        self.assertEqual(h[pc.Home.STATE], app_l / "state")        # 授权状态不漫游
        self.assertEqual(h[pc.Home.DATA], app_l / "data")
        self.assertEqual(h[pc.Home.CACHE], app_l / "cache")
        self.assertEqual(h[pc.Home.RUNTIME], app_l / "runtime")
        self.assertEqual(h[pc.Home.MODELS], app_l / "models")
        # 关键安全边界：授权/数据/缓存/运行时都不得落在漫游 APPDATA
        for k in (pc.Home.STATE, pc.Home.DATA, pc.Home.CACHE, pc.Home.RUNTIME, pc.Home.MODELS):
            self.assertNotIn(str(roaming), str(h[k]))


class TestMacHomes(_Tmp, unittest.TestCase):
    def test_application_support_and_caches(self):
        home = self.tmp()
        with mock.patch.dict(os.environ, {"HOME": str(home)}, clear=True):
            h = pc.default_homes(platform="darwin")
        lib = home / "Library"
        app = lib / "Application Support" / "JianpuCraft"
        self.assertEqual(h[pc.Home.CONFIG], app)
        self.assertEqual(h[pc.Home.STATE], app / "state")
        self.assertEqual(h[pc.Home.DATA], app / "data")
        self.assertEqual(h[pc.Home.CACHE], lib / "Caches" / "JianpuCraft")
        self.assertEqual(h[pc.Home.RUNTIME], app / "runtime")
        self.assertEqual(h[pc.Home.MODELS], app / "models")
        self.assertNotIn("Preferences", str(h[pc.Home.CONFIG]))


class TestLegacyLayout(_Tmp, unittest.TestCase):
    def test_ai_root_env_wins_and_jp_ai_root_ignored(self):
        # 标准安装布局 <AI>/tools/<repo>/score-browser；代码与模型/产物分盘时，
        # 用 SHEET2JP_AI_ROOT 指向 <AI> 即可覆盖，不必搬目录。
        here = Path("/srv/ai/tools/jianpu-craft/score-browser")
        with mock.patch.dict(os.environ, {"SHEET2JP_AI_ROOT": "/srv/ai-alt", "JP_AI_ROOT": "/should-not-use"}, clear=True):
            self.assertEqual(pc.legacy_ai_root(here), Path("/srv/ai-alt"))
        # 无 SHEET2JP_AI_ROOT：按 score-browser 上三级推导 <AI>；JP_AI_ROOT 不是独立开关
        with mock.patch.dict(os.environ, {"JP_AI_ROOT": "/should-not-use"}, clear=True):
            root = pc.legacy_ai_root(here)
        self.assertEqual(root, Path("/srv/ai"))  # score-browser -> jianpu-craft -> tools -> <AI>

    def test_audio_depth_ai_root(self):
        # audio/*.py 上四级到 <AI>；refined_meter / refined_transcribe / stem_voices 同处 audio/
        meter = "/srv/ai/tools/jianpu-craft/audio/refined_meter.py"
        trans = "/srv/ai/tools/jianpu-craft/audio/refined_transcribe.py"
        stem = "/srv/ai/tools/jianpu-craft/audio/stem_voices.py"
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(pc.legacy_ai_root_from_audio(meter), Path("/srv/ai"))
            self.assertEqual(pc.legacy_ai_root_from_audio(trans), Path("/srv/ai"))
            # stem_voices 的 TOOLS=parents[1] 再 .parent.parent，与 parents[3] 同根
            self.assertEqual(pc.legacy_ai_root_from_audio(stem), Path("/srv/ai"))
        # 分盘迁移：SHEET2JP_AI_ROOT 覆盖优先，且不触发 parents 解析
        with mock.patch.dict(os.environ, {"SHEET2JP_AI_ROOT": "/srv/ai-alt"}, clear=True):
            self.assertEqual(pc.legacy_ai_root_from_audio(meter), Path("/srv/ai-alt"))

    def test_data_root_specific_env_then_legacy(self):
        ai = Path("/mnt/old-ai")
        with mock.patch.dict(os.environ, {"SHEETSAGE2_OUT_ROOT": "/mnt/music/sheetsage"}, clear=True):
            self.assertEqual(pc.legacy_data_root(ai), Path("/mnt/music/sheetsage"))
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(pc.legacy_data_root(ai), ai / "outputs" / "audio" / "sheetsage2")

    def test_refined_tifa_fixed_paths(self):
        ai = Path("/srv/ai-alt")
        self.assertEqual(pc.legacy_refined_root(ai), ai / "models/audio/sheetsage2-refined")
        self.assertEqual(pc.legacy_refined_python(pc.legacy_refined_root(ai), False),
                         ai / "models/audio/sheetsage2-refined/venv/bin/python")
        self.assertEqual(pc.legacy_refined_python(pc.legacy_refined_root(ai), True),
                         ai / "models/audio/sheetsage2-refined/venv/Scripts/python.exe")
        t = pc.legacy_tifa_paths(ai)
        self.assertEqual(t["repo"], ai / "vendor/TIFA")
        self.assertEqual(t["model"], ai / "models/audio/TIFA/TIFA-1.0/model.pt")
        self.assertEqual(t["venv"], ai / "models/audio/TIFA/venv")
        here = Path("/repo/score-browser")
        self.assertEqual(pc.legacy_fixed_roots_file(here), here / "allowed_roots.txt")
        self.assertEqual(pc.user_music_dir(Path("/home/u")), Path("/home/u/Music"))
        self.assertEqual(pc.LINUX_MUSIC_MOUNT, Path("/mnt/music"))


class TestDataRootPrecedence(_Tmp, unittest.TestCase):
    def test_worked_example_specific_env_beats_all(self):
        got = pc.resolve_data_root(
            sheetsage2_out_root="/mnt/music/sheetsage",
            data_home="/mnt/data/jianpu",
            legacy_ai_root="/mnt/old-ai",
            os_default_data_home="/home/u/.local/share/jianpu-craft",
        )
        self.assertEqual(got, "/mnt/music/sheetsage")

    def test_new_data_home_beats_legacy_and_os_default(self):
        got = pc.resolve_data_root(
            data_home="/mnt/data/jianpu",
            legacy_ai_root="/mnt/old-ai",
            os_default_data_home="/home/u/.local/share/jianpu-craft",
        )
        self.assertEqual(got, "/mnt/data/jianpu")

    def test_legacy_ai_outputs_beats_os_default(self):
        got = pc.resolve_data_root(
            legacy_ai_root="/mnt/old-ai",
            os_default_data_home="/home/u/.local/share/jianpu-craft",
        )
        self.assertEqual(got, Path("/mnt/old-ai/outputs/audio/sheetsage2"))

    def test_os_default_last_and_cli_first(self):
        # 入参为字符串时原样返回（env/配置是 str）；Path 入参（legacy/home）才返回 Path，
        # 调用方在接入边界统一 Path() 包装（与 server 现有 Path(os.environ...) 一致）。
        self.assertEqual(pc.resolve_data_root(os_default_data_home="/d"), "/d")
        self.assertEqual(
            pc.resolve_data_root(cli_data_root="/cli", sheetsage2_out_root="/env",
                                 data_home="/home", legacy_ai_root="/ai", os_default_data_home="/d"),
            "/cli",
        )

    def test_first_present_strips_and_skips_none(self):
        self.assertIsNone(pc.first_present(None, "  ", None))
        self.assertEqual(pc.first_present(None, " x ", "y"), "x")
        p = Path("/tmp/x")
        self.assertIs(pc.first_present(None, p, "z"), p)


class TestEffectiveDataRootE1c(unittest.TestCase):
    OSDEF = "/home/u/.local/share/jianpu-craft"

    def test_fresh_install_uses_os_default_data_home(self):
        root, info = pc.effective_data_root(
            environ={}, platform="linux",
            legacy_ai_root="/srv/ai", legacy_anchor_external=False,
            legacy_data_exists=False, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path(self.OSDEF))
        self.assertEqual(info["source"], "os_default")
        self.assertFalse(info["legacy_available"])
        self.assertTrue(any("用户数据目录" in n and "JIANPU_DATA_HOME" in n for n in info["notices"]))

    def test_legacy_on_disk_kept_without_external_env(self):
        root, info = pc.effective_data_root(
            environ={}, platform="linux",
            legacy_ai_root="/srv/ai", legacy_anchor_external=False,
            legacy_data_exists=True, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path("/srv/ai/outputs/audio/sheetsage2"))
        self.assertEqual(info["source"], "legacy")
        self.assertTrue(info["legacy_on_disk"])
        self.assertFalse(info["legacy_explicit"])
        self.assertTrue(any("旧数据目录" in n and "不会自动移动" in n for n in info["notices"]))

    def test_external_ai_root_forces_legacy_notice_without_machine_marker(self):
        env = {"SHEET2JP_AI_ROOT": "/srv/ai"}
        root, info = pc.effective_data_root(
            environ=env, platform="linux",
            legacy_ai_root="/srv/ai", legacy_anchor_external=True,
            legacy_data_exists=False, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path("/srv/ai/outputs/audio/sheetsage2"))
        self.assertEqual(info["source"], "legacy")
        self.assertTrue(info["legacy_explicit"])
        self.assertEqual(info["markers"], ["outputs/audio/sheetsage2"])
        self.assertTrue(any("SHEET2JP_AI_ROOT" in n and "兼容回退" in n
                            for n in info["notices"]))
        self.assertFalse(any("开发机" in n for n in info["notices"]))

    def test_sheetsage2_out_root_beats_data_home_and_legacy(self):
        env = {"SHEETSAGE2_OUT_ROOT": "/custom/sheets", "JIANPU_DATA_HOME": "/new/data",
               "SHEET2JP_AI_ROOT": "/mnt/old-ai"}
        root, info = pc.effective_data_root(
            environ=env, platform="linux",
            legacy_ai_root="/mnt/old-ai", legacy_anchor_external=True,
            legacy_data_exists=True, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path("/custom/sheets"))
        self.assertEqual(info["source"], "sheetsage2_out_root")

    def test_data_home_beats_legacy_when_no_sheetsage2(self):
        env = {"JIANPU_DATA_HOME": "/new/data", "SHEET2JP_AI_ROOT": "/mnt/old-ai"}
        root, info = pc.effective_data_root(
            environ=env, platform="linux",
            legacy_ai_root="/mnt/old-ai", legacy_anchor_external=True,
            legacy_data_exists=True, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path("/new/data"))
        self.assertEqual(info["source"], "data_home")
        self.assertEqual(info["notices"], [])

    def test_cli_data_root_highest(self):
        root, info = pc.effective_data_root(
            cli_data_root="/cli",
            environ={"SHEETSAGE2_OUT_ROOT": "/env", "JIANPU_DATA_HOME": "/home",
                     "SHEET2JP_AI_ROOT": "/ai"},
            legacy_ai_root="/ai", legacy_anchor_external=True,
            legacy_data_exists=True, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path("/cli"))
        self.assertEqual(info["source"], "cli")

    def test_explicit_custom_sheetsage2_no_legacy_notice(self):
        env = {"SHEETSAGE2_OUT_ROOT": "/data/music/sheets"}
        root, info = pc.effective_data_root(
            environ=env, platform="linux",
            legacy_ai_root="/srv/ai", legacy_anchor_external=False,
            legacy_data_exists=False, os_default_data_home=self.OSDEF,
        )
        self.assertEqual(root, Path("/data/music/sheets"))
        self.assertEqual(info["source"], "sheetsage2_out_root")
        self.assertEqual(info["notices"], [])

    def test_markers_describe_layout_but_not_media_mount(self):
        found = pc.detect_legacy_markers(
            "/home/u/AI/outputs/audio/sheetsage2", "J:\\Old\\outputs\\audio\\sheetsage2",
            "/mnt/music", {"JP_ALLOWED_ROOTS": "/mnt/music"},
        )
        self.assertEqual(found, ["outputs/audio/sheetsage2"])

    def test_runtime_module_carries_no_machine_specific_paths(self):
        """公开面护栏：运行时模块里不出现某台机器的开发目录（提示文字也不许）。

        断言用的片段在测试里拼出来，避免这段“反例表”自己又把开发机路径写进公开树。
        """
        needles = ("/mnt/" + "project", "J:" + "\\" + "AI",
                   "D:" + "\\" + "Projects", "keh" + "rei")
        src = Path(pc.__file__).read_text(encoding="utf-8")
        for needle in needles:
            self.assertNotIn(needle, src)


class TestResolveHomeE3(_Tmp, unittest.TestCase):
    """E3：单类目录根 = 显式 JIANPU_<KIND>_HOME > OS 默认；旧聚合根不参与。"""

    def test_explicit_env_wins(self):
        base = self.tmp()
        for kind, var in ((pc.Home.STATE, "JIANPU_STATE_HOME"),
                          (pc.Home.CONFIG, "JIANPU_CONFIG_HOME"),
                          (pc.Home.CACHE, "JIANPU_CACHE_HOME"),
                          (pc.Home.RUNTIME, "JIANPU_RUNTIME_HOME"),
                          (pc.Home.MODELS, "JIANPU_MODELS_HOME"),
                          (pc.Home.DATA, "JIANPU_DATA_HOME")):
            want = base / kind
            env = {var: str(want), "SHEET2JP_AI_ROOT": "/mnt/old-ai"}
            got, info = pc.resolve_home(kind, environ=env, platform="linux")
            self.assertEqual(got, want, kind)
            self.assertEqual(info["source"], f"env:{var}")
            self.assertEqual(info["env"], var)

    def test_linux_defaults_state_and_config_split(self):
        base = self.tmp()
        env = {"XDG_CONFIG_HOME": str(base / "cfg"), "XDG_STATE_HOME": str(base / "st"),
               "XDG_DATA_HOME": str(base / "data"), "XDG_CACHE_HOME": str(base / "cache")}
        got, info = pc.resolve_home(pc.Home.STATE, environ=env, platform="linux")
        self.assertEqual(got, base / "st" / pc.APP_DIR_LINUX)
        self.assertEqual(info["source"], "xdg:XDG_STATE_HOME")
        got, _ = pc.resolve_home(pc.Home.CONFIG, environ=env, platform="linux")
        self.assertEqual(got, base / "cfg" / pc.APP_DIR_LINUX)
        got, _ = pc.resolve_home(pc.Home.MODELS, environ=env, platform="linux")
        self.assertEqual(got, base / "data" / pc.APP_DIR_LINUX / "models")

    def test_source_labels_xdg_vs_default(self):
        """§7.5：默认根要能看出是 XDG 变量驱动还是 ~/ 兜底，显式 JIANPU_* 仍最高。"""
        base = self.tmp()
        env = {"XDG_CONFIG_HOME": str(base / "cfg"), "XDG_STATE_HOME": str(base / "st"),
               "XDG_DATA_HOME": str(base / "data"), "XDG_CACHE_HOME": str(base / "cache")}
        want = {
            pc.Home.STATE: "xdg:XDG_STATE_HOME",
            pc.Home.CONFIG: "xdg:XDG_CONFIG_HOME",
            pc.Home.CACHE: "xdg:XDG_CACHE_HOME",
            pc.Home.DATA: "xdg:XDG_DATA_HOME",
            pc.Home.RUNTIME: "xdg:XDG_DATA_HOME",  # 挂在 DATA 下
            pc.Home.MODELS: "xdg:XDG_DATA_HOME",
        }
        for kind, source in want.items():
            _, info = pc.resolve_home(kind, environ=env, platform="linux")
            self.assertEqual(info["source"], source, kind)
            self.assertEqual(info["xdg"], source.split(":", 1)[1], kind)

        # 未设 XDG（或设了相对路径不采用）→ 兜底，标 default，且不带 xdg 键
        for bare in ({}, {"XDG_STATE_HOME": "relative/state"}):
            _, info = pc.resolve_home(pc.Home.STATE, environ=bare, platform="linux")
            self.assertEqual(info["source"], "default")
            self.assertNotIn("xdg", info)

        # 显式覆盖优先于 XDG，标签仍是 env:
        _, info = pc.resolve_home(pc.Home.STATE, environ={**env, "JIANPU_STATE_HOME": str(base / "mine")},
                                  platform="linux")
        self.assertEqual(info["source"], "env:JIANPU_STATE_HOME")

        # Windows / macOS 没有 XDG 语义，一律 default
        _, info = pc.resolve_home(pc.Home.STATE, environ={"LOCALAPPDATA": str(base / "Local")},
                                  platform="win32")
        self.assertEqual(info["source"], "default")
        _, info = pc.resolve_home(pc.Home.STATE, environ={}, platform="darwin")
        self.assertEqual(info["source"], "default")

    def test_windows_state_is_localappdata_not_roaming(self):
        base = self.tmp()
        env = {"APPDATA": str(base / "Roaming"), "LOCALAPPDATA": str(base / "Local")}
        got, _ = pc.resolve_home(pc.Home.STATE, environ=env, platform="win32")
        self.assertEqual(got, base / "Local" / pc.APP_DIR_WIN_MAC / "state")
        self.assertNotIn("Roaming", str(got))
        got, _ = pc.resolve_home(pc.Home.CONFIG, environ=env, platform="win32")
        self.assertEqual(got, base / "Roaming" / pc.APP_DIR_WIN_MAC)

    def test_legacy_root_does_not_move_state(self):
        base = self.tmp()
        env = {"SHEET2JP_AI_ROOT": str(base / "AI"),
               "LOCALAPPDATA": str(base / "Local"), "APPDATA": str(base / "Roaming")}
        got, _ = pc.resolve_home(pc.Home.STATE, environ=env, platform="win32")
        self.assertEqual(got, base / "Local" / pc.APP_DIR_WIN_MAC / "state")

    def test_app_kind_refused_and_unknown_kind(self):
        with self.assertRaises(ValueError):
            pc.resolve_home(pc.Home.APP, environ={}, platform="linux")
        with self.assertRaises(ValueError):
            pc.resolve_home("nope", environ={}, platform="linux")

    def test_home_env_table_covers_non_app_kinds(self):
        self.assertEqual(set(pc.HOME_ENV), set(pc.HOME_KINDS) - {pc.Home.APP})
        self.assertEqual(pc.HOME_ENV[pc.Home.DATA], pc.DATA_HOME_ENV)


class TestRuntimeRootResolutionE5(_Tmp, unittest.TestCase):
    """便携版 app/ 与普通 clone 不猜父目录；旧聚合根只在显式或可识别时生效。"""

    def test_portable_app_uses_runtime_models_homes(self):
        base = self.tmp()
        app = base / "JianpuCraft" / "jianpu-craft-0.1.2-win-x64" / "app"
        app.mkdir(parents=True)
        env = {"LOCALAPPDATA": str(base / "Local")}
        self.assertIsNone(pc.detect_ai_root(app, env))

        refined = pc.resolve_refined_root(app, env, "win32")
        self.assertEqual(refined, base / "Local" / "JianpuCraft" / "runtime")
        self.assertEqual(pc.resolve_refined_python(refined, True, env),
                         refined / "venv" / "Scripts" / "python.exe")

        tifa = pc.resolve_tifa_paths(app, env, "win32")
        self.assertEqual(tifa["repo"], base / "Local" / "JianpuCraft" / "runtime" / "TIFA")
        self.assertEqual(tifa["venv"], base / "Local" / "JianpuCraft" / "runtime" / "TIFA-venv")
        self.assertEqual(tifa["model"],
                         base / "Local" / "JianpuCraft" / "models" / "TIFA" / "TIFA-1.0" / "model.pt")

        # effective_data_root 也不再把便携包父目录当旧数据根
        root, info = pc.effective_data_root(
            environ=env, platform="win32", here=app / "score-browser",
            legacy_ai_root=pc.detect_ai_root(app, env),
            os_default_data_home=base / "Local" / "JianpuCraft" / "data",
        )
        self.assertEqual(root, base / "Local" / "JianpuCraft" / "data")
        self.assertEqual(info["source"], "os_default")

    def test_plain_clone_does_not_guess_parent(self):
        base = self.tmp()
        app = base / "Projects" / "jianpu-craft"
        app.mkdir(parents=True)
        self.assertIsNone(pc.detect_ai_root(app, {}))
        env = {"XDG_DATA_HOME": str(base / "xdg")}
        refined = pc.resolve_refined_root(app, env, "linux")
        self.assertEqual(refined, base / "xdg" / pc.APP_DIR_LINUX / "runtime")

    def test_legacy_requires_explicit_or_recognized_layout_with_marker(self):
        base = self.tmp()
        app = base / "AI" / "tools" / "jianpu-craft"
        app.mkdir(parents=True)
        # 目录名像旧布局但没有任何旧标志目录：仍不猜
        self.assertIsNone(pc.detect_ai_root(app, {}))
        (base / "AI" / "outputs" / "audio" / "sheetsage2").mkdir(parents=True)
        self.assertEqual(pc.detect_ai_root(app, {}), base / "AI")
        env = {"SHEET2JP_AI_ROOT": str(base / "custom-ai")}
        self.assertEqual(pc.detect_ai_root(app, env), base / "custom-ai")
        self.assertEqual(pc.resolve_refined_root(app, env, "linux"),
                         base / "custom-ai" / "models" / "audio" / "sheetsage2-refined")
        tifa = pc.resolve_tifa_paths(app, env, "linux")
        self.assertEqual(tifa["repo"], base / "custom-ai" / "vendor" / "TIFA")

    def test_explicit_refined_and_tifa_env_overrides(self):
        base = self.tmp()
        env = {"REFINED_ROOT": str(base / "rt"), "REFINED_PY": str(base / "py.exe"),
               "TIFA_REPO": str(base / "tifa"), "TIFA_VENV": str(base / "tv"),
               "TIFA_MODEL": str(base / "m.pt")}
        self.assertEqual(pc.resolve_refined_root(base / "app", env, "linux"), base / "rt")
        self.assertEqual(pc.resolve_refined_python(base / "rt", True, env), base / "py.exe")
        tifa = pc.resolve_tifa_paths(base / "app", env, "linux")
        self.assertEqual(tifa, {"repo": base / "tifa", "venv": base / "tv", "model": base / "m.pt"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
