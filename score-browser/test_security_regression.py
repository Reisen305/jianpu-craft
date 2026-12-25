"""P2 安全回归：3B 短期 Grant + 3C 来源授权 + 原生选择签发闭环的可重复隔离测试。

纯标准库 unittest（与仓库 audio/test_shared_sections_keys.py 一致）。运行：

    cd score-browser && python3 test_security_regression.py
    # 或：python3 -m unittest test_security_regression -v

全部在临时目录与随机本地端口进行：不弹真实 OS 对话框（native_pick._RUNNER 注入）、
不碰 8317、不读写真实曲库 / audio_sources.json。每个用例用独立歌曲名与外部目录隔离，
Grant nonce 一次性、用后即清，避免登记父目录授权与 nonce 重放造成用例间耦合。
"""
from __future__ import annotations

import http.server
import json
import os
import re
import shutil
import socket
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

_HERE = Path(__file__).resolve().parent
_TMP = Path(tempfile.mkdtemp(prefix="secreg_"))
_OUT = _TMP / "out"
_OUT.mkdir(parents=True)
(_OUT / "audio_sources.json").write_text("{}", encoding="utf-8")
os.environ["SHEETSAGE2_OUT_ROOT"] = str(_OUT)
sys.path.insert(0, str(_HERE))

import import_jp  # noqa: E402
import native_pick  # noqa: E402
import server  # noqa: E402

PORT = 0
HTTPD: http.server.ThreadingHTTPServer | None = None

# 绑定用例要一个「确定不是当前平台」的取值：写死 "win32" 在 Windows 上就成了正确平台，
# 断言会反过来失败（Linux 专用假设，2026-12-11 Windows 回归时踩到）。
_OTHER_PLATFORM = "linux" if sys.platform == "win32" else "win32"


def setUpModule() -> None:
    global HTTPD, PORT
    HTTPD = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    PORT = HTTPD.server_address[1]
    server.PORT = PORT  # Host 门禁要求端口与本服务一致
    threading.Thread(target=HTTPD.serve_forever, daemon=True).start()


def tearDownModule() -> None:
    native_pick._RUNNER = None
    if HTTPD is not None:
        HTTPD.shutdown()
    shutil.rmtree(_TMP, ignore_errors=True)


class Base(unittest.TestCase):
    def setUp(self) -> None:
        server._SELECTIONS.clear()
        server._PICKED.clear()
        native_pick._RUNNER = None

    def tearDown(self) -> None:
        server._SELECTIONS.clear()
        server._PICKED.clear()
        native_pick._RUNNER = None

    # -- 资源工厂 ---------------------------------------------------------
    def newdir(self, prefix: str = "d") -> Path:
        d = _TMP / f"{prefix}_{uuid.uuid4().hex[:8]}"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def song(self, name: str | None = None) -> Path:
        s = _OUT / (name or f"song_{uuid.uuid4().hex[:8]}")
        (s / "固定调简谱").mkdir(parents=True, exist_ok=True)
        return s

    def grant(self, **kw) -> dict:
        kw.setdefault("session_id", server._SEL_SERVER_SESSION)
        kw.setdefault("ops", ["read_dir"])
        g = server.selection_open(**kw)
        assert g is not None, "测试 Grant 签发失败"
        return g

    # -- HTTP -------------------------------------------------------------
    def req(self, method: str, path: str, body=None, headers=None):
        h = {"Host": f"127.0.0.1:{PORT}"}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
            h.setdefault("Origin", f"http://127.0.0.1:{PORT}")
        if headers:
            h.update(headers)
        r = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}",
                                   data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(r) as resp:
                txt = resp.read().decode()
                return resp.status, (json.loads(txt) if txt else {})
        except urllib.error.HTTPError as e:
            txt = e.read().decode()
            try:
                return e.code, json.loads(txt)
            except Exception:
                return e.code, {"_raw": txt}


class TestGrantCore(Base):
    def test_roundtrip_containment_and_traversal(self):
        a = self.newdir("ga"); (a / "sub").mkdir()
        (a / "f.mp3").write_bytes(b"x")
        b = self.newdir("gb")
        n = self.grant(roots=[a], ops=["read_dir"])["nonce"]
        ok, _ = server.selection_check(n, server._SEL_SERVER_SESSION, str(a / "sub"), "read_dir")
        self.assertTrue(ok)
        n2 = self.grant(roots=[a], ops=["read_dir"])["nonce"]
        ok, _ = server.selection_check(n2, server._SEL_SERVER_SESSION, str(b / "x"), "read_dir")
        self.assertFalse(ok)
        n3 = self.grant(roots=[a], ops=["read_dir"])["nonce"]
        ok, _ = server.selection_check(n3, server._SEL_SERVER_SESSION,
                                       str(a / ".." / "gb" / "x"), "read_dir")
        self.assertFalse(ok)

    def test_symlink_escape_and_loop(self):
        a = self.newdir("sa"); out = self.newdir("so")
        (out / "o.mp3").write_bytes(b"x")
        try:
            (a / "escape").symlink_to(out, target_is_directory=True)
            (a / "loop").symlink_to(a / "loop", target_is_directory=True)
        except OSError:
            self.skipTest("当前环境不允许创建 symlink")
        n = self.grant(roots=[a], ops=["read_dir"])["nonce"]
        self.assertFalse(server.selection_check(n, server._SEL_SERVER_SESSION,
                                                str(a / "escape" / "o.mp3"), "read_dir")[0])
        n2 = self.grant(roots=[a], ops=["read_dir"])["nonce"]
        self.assertIsInstance(server.selection_check(n2, server._SEL_SERVER_SESSION,
                                                      str(a / "loop" / "x"), "read_dir")[0], bool)

    def test_expiry_revoke_replay_session_op(self):
        a = self.newdir("ea"); f = a / "s.flac"; f.write_bytes(b"x")
        g = self.grant(roots=[a], ops=["read_media"]); n = g["nonce"]
        self.assertFalse(server.selection_check(n, "other", str(f), "read_media")[0])  # 会话
        self.assertIn(n, server._SELECTIONS)  # 错误会话不消费
        self.assertFalse(server.selection_check(n, server._SEL_SERVER_SESSION, str(f), "read_dir")[0])  # Op
        self.assertIn(n, server._SELECTIONS)
        self.assertTrue(server.selection_check(n, server._SEL_SERVER_SESSION, str(f), "read_media")[0])
        self.assertFalse(server.selection_check(n, server._SEL_SERVER_SESSION, str(f), "read_media")[0])  # 重放
        g2 = self.grant(roots=[a], ops=["read_media"]); n2 = g2["nonce"]
        server.selection_revoke(n2)
        self.assertFalse(server.selection_check(n2, server._SEL_SERVER_SESSION, str(f), "read_media")[0])
        g3 = self.grant(roots=[a], ops=["read_media"], ttl=60); n3 = g3["nonce"]
        server._SELECTIONS[n3]["expires_at"] = time.time() - 1
        self.assertFalse(server.selection_check(n3, server._SEL_SERVER_SESSION, str(f), "read_media")[0])

    def test_consume_false_reusable_in_grant(self):
        a = self.newdir("cf"); (a / "sub").mkdir()
        n = self.grant(roots=[a], ops=["read_dir"])["nonce"]
        for _ in range(3):
            ok, _ = server.selection_check(n, server._SEL_SERVER_SESSION,
                                           str(a / "sub"), "read_dir", consume=False)
            self.assertTrue(ok)
        self.assertIn(n, server._SELECTIONS)  # 只读导航不消费

    def test_platform_version_and_song_binding(self):
        a = self.newdir("pv"); f = a / "x.flac"; f.write_bytes(b"x")
        song_a = self.song("bindA"); song_b = self.song("bindB")
        # 未绑定字段不要求
        n0 = self.grant(roots=[a], ops=["import_source"])["nonce"]
        self.assertIsNotNone(server.selection_authorize_import(n0, f, op="import_source"))
        # registry_write 强制 platform+version
        g = self.grant(roots=[], files=[f], ops=["registry_write"],
                       platform=sys.platform, version="v1", song=str(song_a))
        n = g["nonce"]
        self.assertIsNone(server.selection_authorize_import(
            n, f, platform=_OTHER_PLATFORM, version="v1", op="registry_write", song=song_a))  # 平台错
        self.assertIn(n, server._SELECTIONS)
        self.assertIsNone(server.selection_authorize_import(
            n, f, platform=sys.platform, version="v2", op="registry_write", song=song_a))  # 版本错
        self.assertIn(n, server._SELECTIONS)
        self.assertIsNone(server.selection_authorize_import(
            n, f, platform=sys.platform, version="v1", op="registry_write", song=song_b))  # 歌曲错
        self.assertIn(n, server._SELECTIONS)  # 失败均不消费
        snap = server.selection_authorize_import(
            n, f, platform=sys.platform, version="v1", op="registry_write", song=song_a)
        self.assertIsNotNone(snap)
        self.assertNotIn(n, server._SELECTIONS)  # 全对才消费

    def test_limits_ttl_tamper_and_unknown_op(self):
        a = self.newdir("lm")
        self.assertIsNone(server.selection_open(session_id="s", roots=[a], ops=["bogus"]))
        self.assertIsNone(server.selection_open(session_id="s", roots=[a], ops=["read_dir"], ttl=float("nan")))
        self.assertIsNone(server.selection_open(session_id="s", roots=[a], ops=["read_dir"], ttl=10**400))
        self.assertIsNone(server.selection_open(session_id="", roots=[a], ops=["read_dir"]))
        big = [str(a)] * (server._SEL_MAX_INPUT + 1)
        self.assertIsNone(server.selection_open(session_id="s", roots=big, ops=["read_dir"]))
        g = self.grant(roots=[a], ops=["read_dir"])
        g["roots"].append("/etc"); g["ops"].append("read_media"); g["expires_at"] = 0
        inner = server._SELECTIONS[g["nonce"]]
        self.assertNotIn("/etc", inner["roots"])
        self.assertNotIn("read_media", inner["ops"])
        self.assertGreater(inner["expires_at"], time.time())


class TestImportJpAndLrc(Base):
    def test_discover_recursive_skip_and_symlink(self):
        d = self.newdir("imp"); (d / "sub").mkdir()
        (d / "a.jp").write_text("1 2\n", encoding="utf-8")
        (d / "sub" / "b.jpfun").write_text("1 2\n", encoding="utf-8")
        out = self.newdir("impout"); (out / "evil.jp").write_text("1 2\n", encoding="utf-8")
        try:
            (d / "escape").symlink_to(out, target_is_directory=True)
        except OSError:
            self.skipTest("当前环境不允许 symlink")
        found = {p.name for p in import_jp.discover(d, [(d.resolve(), True)])}
        self.assertIn("a.jp", found)
        self.assertIn("b.jpfun", found)
        self.assertNotIn("evil.jp", found)
        # 越界目录根本不被遍历
        touched = []
        real_iterdir = Path.iterdir
        def spy(self_p):
            touched.append(str(self_p)); return real_iterdir(self_p)
        Path.iterdir = spy
        try:
            import_jp.discover(d, [(d.resolve(), True)])
        finally:
            Path.iterdir = real_iterdir
        self.assertFalse(any(t == str(out) or t.startswith(str(out) + os.sep) for t in touched))

    def test_authorized_merge_narrowing_and_file_grant(self):
        static = self.newdir("st"); gdir = self.newdir("gd"); other = self.newdir("ot")
        f = static / "s.jp"; f.write_text("1 2\n", encoding="utf-8")
        # 有 Grant 时静态根仍参与；root_entries 只含本次来源相关根
        auth = import_jp.authorized_for_import(f, static_roots=[static], grant_roots=[gdir])
        self.assertIsNotNone(auth)
        _, entries = auth
        keys = {str(p) for p, _ in entries}
        self.assertIn(str(static.resolve()), keys)
        self.assertNotIn(str(gdir.resolve()), keys)  # 无关 Grant 根不带入
        # 根外拒绝
        self.assertIsNone(import_jp.authorized_for_import(other / "x.jp", static_roots=[static]))
        # 文件 Grant 仅精确文件，不递归父目录
        single = import_jp.discover(f, [(f.resolve(), False)])
        self.assertEqual([p.name for p in single], ["s.jp"])
        sibling = gdir / "z.jp"; sibling.write_text("1\n", encoding="utf-8")
        self.assertEqual(import_jp.discover(sibling, [(f.resolve(), False)]), [])

    def test_find_lrc_root_and_registry(self):
        # ROOT 内普通 lrc
        s1 = self.song("lrc1"); (s1 / "a.lrc").write_text("[00:01]hi", encoding="utf-8")
        r = server.find_lrc("lrc1")
        self.assertTrue(r and Path(r).name == "a.lrc")
        # ROOT 内指向外部的 lrc symlink 拒绝
        s2 = self.song("lrc2"); out = self.newdir("lrcout")
        (out / "e.lrc").write_text("x", encoding="utf-8")
        try:
            (s2 / "link.lrc").symlink_to(out / "e.lrc")
        except OSError:
            self.skipTest("当前环境不允许 symlink")
        self.assertIsNone(server.find_lrc("lrc2"))
        # 登记音源旁同名 lrc：普通返回；逃逸 symlink 拒绝
        s3 = self.song("lrc3")  # 无 lrc，走登记
        album = self.newdir("album"); audio = album / "song.flac"; audio.write_bytes(b"x")
        (album / "song.lrc").write_text("[00:01]la", encoding="utf-8")
        m = server.load_audio_sources()
        server.set_audio_source(m, "lrc3", str(audio)); server.save_audio_sources(m)
        r = server.find_lrc("lrc3")
        self.assertTrue(r and Path(r).name == "song.lrc")
        os.remove(album / "song.lrc")
        try:
            (album / "song.lrc").symlink_to(out / "e.lrc")
        except OSError:
            self.skipTest("当前环境不允许 symlink")
        self.assertIsNone(server.find_lrc("lrc3"))


class TestNativePicker(Base):
    def test_classify_exit_code_whitelist(self):
        """退出码归类是纯逻辑，与平台无关（Windows 上也必须成立的契约）。"""
        class P:
            def __init__(self, code, out="", err=""):
                self.returncode, self.stdout, self.stderr = code, out, err
        self.assertEqual(native_pick._classify(P(0, "/x.flac")).status, "ok")
        self.assertEqual(native_pick._classify(P(1)).status, "cancelled")
        self.assertEqual(native_pick._classify(P(5)).status, "timeout")
        for code in (2, 3, 4):
            self.assertEqual(native_pick._classify(P(code, "", "err")).status, "error")

    def test_backend_fallback_ladder(self):
        """zenity 后端错误 -> 回退 kdialog；取消 / 超时不弹第二个。

        只在真有 zenity/kdialog 的桌面会话里成立（Linux 实现）；Windows 走 pick_windows.ps1
        单后端（见 test_windows_backend_argv_and_roundtrip），这里跳过而不是伪造后端。"""
        if "zenity" not in native_pick._backends():
            self.skipTest("本机没有 zenity 后端（Windows 走 PowerShell 单后端）")
        calls = []
        def runner(backend, argv):
            calls.append(backend)
            if backend == "zenity":
                return native_pick.PickOutcome("error", message="zenity fail")
            return "/tmp/k.flac"
        native_pick._RUNNER = runner
        o = native_pick.pick_file(title="t")
        self.assertTrue(o.ok and o.path == "/tmp/k.flac" and calls[:2] == ["zenity", "kdialog"])
        for outcome, expect in ((native_pick.PickOutcome("cancelled"), "cancelled"),
                                (native_pick.PickOutcome("timeout"), "timeout")):
            calls.clear()
            def one(backend, argv, oc=outcome):
                calls.append(backend); return oc
            native_pick._RUNNER = one
            r = native_pick.pick_file(title="t")
            self.assertEqual(r.status, expect)
            self.assertEqual(calls, ["zenity"])

    def test_native_picker_absent_on_this_platform(self):
        """没有原生对话框后端的平台（无桌面的 Linux / 无 PowerShell 的 Windows）：

        必须明确报不可用（available() False、pick 返回 unavailable），
        而不是假装支持，也不能降级成信任浏览器传来的路径。"""
        if native_pick.available():
            self.skipTest("本机有原生对话框后端")
        self.assertFalse(native_pick.available())
        self.assertEqual(native_pick.pick_file(title="t").status, "unavailable")

    @unittest.skipUnless(sys.platform == "win32", "Windows 专用：PowerShell 选择后端")
    def test_windows_backend_argv_and_roundtrip(self):
        """Windows 后端：argv 走 pick_windows.ps1 + 结果文件回传，UTF-8 路径不被代码页写坏。"""
        self.assertIn("ps", native_pick._backends())
        argv = native_pick._argv("ps", "file", "选择音频")
        self.assertIn("-File", argv)
        self.assertIn(str(native_pick._PS_SCRIPT), argv)
        self.assertIn("-STA", argv)
        out = Path(argv[argv.index("-Out") + 1])
        try:
            picked = "D:\\Music音乐\\東方\\恋色マスタースパーク.flac"
            out.write_text(picked + "\n", encoding="utf-8")
            self.assertEqual(native_pick._read_ps_out(argv), picked)
            self.assertFalse(out.exists(), "读完应删掉临时结果文件")
            self.assertEqual(native_pick._read_ps_out(argv), "")
        finally:
            if out.exists():
                out.unlink()

    def test_pick_native_endpoint_reports_absence(self):
        """无后端平台的 HTTP 语义：明确 503 + 指路（JP_ALLOWED_ROOTS），不签发 nonce。"""
        if native_pick.available():
            self.skipTest("本机有原生对话框后端")
        song = self.song("pickNone")
        st, b = self.req("POST", "/api/pick-native", {"op": "registry_write", "song": song.name})
        self.assertEqual(st, 503)
        self.assertIn("JP_ALLOWED_ROOTS", b.get("error", ""))
        self.assertNotIn("nonce", b)


class TestHttpEndpoints(Base):
    def test_browse_static_grant_and_header_nonce(self):
        # 静态根内目录必须在 ROOT(_OUT) 下；newdir() 建在 _TMP（ROOT 兄弟）属根外。
        inside = _OUT / f"bin_{uuid.uuid4().hex[:8]}"
        (inside / "sub").mkdir(parents=True)
        (inside / "a.mp3").write_bytes(b"x")
        outside = self.newdir("bout")
        st, b = self.req("GET", f"/api/browse?path={inside}")
        self.assertEqual(st, 200)
        st, _ = self.req("GET", f"/api/browse?path={outside}")
        self.assertEqual(st, 403)
        g = self.grant(roots=[outside], ops=["read_dir"])
        st, _ = self.req("GET", f"/api/browse?path={outside}",
                         headers={"X-Select-Nonce": g["nonce"]})
        self.assertEqual(st, 200)
        # query nonce 不再生效
        st, _ = self.req("GET", f"/api/browse?path={outside}&nonce={g['nonce']}")
        self.assertEqual(st, 403)

    def test_import_jp_authorization(self):
        # 注意：/api/import-jp 端点把 import_jp_apply 的结果直接 200 返回，授权失败体现在
        # body.ok=False / error（不产生导入副作用）；状态码不像 audio-source/open 那样映射成 403。
        src = self.newdir("imphttp"); (src / "d.jp").write_text("@title t\n1 2\n", encoding="utf-8")
        st, b = self.req("POST", "/api/import-jp", {"path": str(src / "d.jp"), "dryRun": True})
        self.assertEqual(st, 200)
        self.assertFalse(b.get("ok"))
        self.assertIn("授权", b.get("error", ""))  # 根外无 Grant
        g = self.grant(roots=[src], ops=["import_source"])
        st, b = self.req("POST", "/api/import-jp", {"path": str(src / "d.jp"), "dryRun": True},
                         headers={"X-Select-Nonce": g["nonce"]})
        self.assertEqual(st, 200)
        self.assertTrue(b.get("ok") or b.get("results"))
        # 错误 Op 的 Grant 不放行（业务拒绝，body.ok=False）
        g2 = self.grant(roots=[src], ops=["read_dir"])
        st, b = self.req("POST", "/api/import-jp", {"path": str(src / "d.jp"), "dryRun": True},
                         headers={"X-Select-Nonce": g2["nonce"]})
        self.assertEqual(st, 200)
        self.assertFalse(b.get("ok"))

    def test_import_jp_text_paste(self):
        # 粘贴导入：内容只落进产物根下的新谱组，不做来源路径授权；
        # 空 / NUL / 超长一律 ok=False 且不写盘（错误码仍是 200，与 /api/import-jp 一致）。
        from unittest import mock
        st, b = self.req("POST", "/api/import-jp-text", {"text": "  \n\t "})
        self.assertEqual(st, 200)
        self.assertFalse(b.get("ok"))
        self.assertIn("空", b.get("error", ""))
        st, b = self.req("POST", "/api/import-jp-text", {"text": "H.title: a\x00b"})
        self.assertFalse(b.get("ok"))
        self.assertIn("NUL", b.get("error", ""))
        with mock.patch.object(server, "IMPORT_TEXT_MAX", 8):
            st, b = self.req("POST", "/api/import-jp-text", {"text": "H.title: 0123456789"})
        self.assertFalse(b.get("ok"))
        self.assertIn("上限", b.get("error", ""))
        # 歌名按目录名清洗：路径分隔、Windows 非法字符、开头的点都进不了目录名
        dirty = import_jp._safe_name('..\\../a:b*c?"<>|')
        for ch in '\\/:*?"<>|':
            self.assertNotIn(ch, dirty)
        self.assertFalse(dirty.startswith("."))

    @unittest.skipUnless(shutil.which("node"), "简谱排版要 node")
    def test_import_jp_text_renders(self):
        text = "H.title: 粘贴回归\nH.author: t\nH.signature: 1=C5 4/4\n1 2 3 4 | 5 6 7 1\n"
        st, b = self.req("POST", "/api/import-jp-text", {"text": text})
        self.assertEqual(st, 200, b)
        self.assertTrue(b.get("ok"), b)
        self.assertEqual(b.get("song"), "粘贴回归")   # 没给歌名：取脚本头 H.title
        self.assertTrue(Path(b["target"]).is_file())
        st, b2 = self.req("POST", "/api/import-jp-text", {"text": text})
        self.assertTrue(b2.get("skipped"))            # 再贴一次：不勾覆盖就跳过

    def test_pick_native_grant_root_and_revoke(self):
        # 目录授权：路径只来自服务端对话框（这里注入后端代替真弹窗），页面只发 op 码。
        from unittest import mock
        d = self.newdir("groot"); sub = d / "sub"; sub.mkdir()
        (sub / "a.mp3").write_bytes(b"x")
        st, _ = self.req("GET", f"/api/browse?path={sub}")
        self.assertEqual(st, 403)
        with mock.patch.object(native_pick, "available", return_value=True):
            native_pick._RUNNER = lambda backend, argv: str(d)   # 用户在对话框里选了 d
            st, b = self.req("POST", "/api/pick-native", {"op": "grant_root"})
            self.assertEqual(st, 200, b)
            self.assertTrue(b.get("ok"))
            self.assertEqual(Path(b["path"]), d.resolve())
        st, _ = self.req("GET", f"/api/browse?path={sub}")
        self.assertEqual(st, 200)          # 授权后整棵子树可浏览（只读）
        st, g = self.req("GET", "/api/picked-roots")
        self.assertEqual(st, 200)
        self.assertIn(str(d.resolve()), [x["path"] for x in g["granted"]])
        st, b = self.req("POST", "/api/pick-native", {"op": "revoke_root", "path": str(d)})
        self.assertTrue(b.get("ok"))
        st, _ = self.req("GET", f"/api/browse?path={sub}")
        self.assertEqual(st, 403)          # 撤销立刻生效
        # 页面直接带 path 不构成授权：对话框取消就等于没有授权
        with mock.patch.object(native_pick, "available", return_value=True):
            native_pick._RUNNER = lambda backend, argv: None
            st, b = self.req("POST", "/api/pick-native", {"op": "grant_root", "path": str(d)})
            self.assertTrue(b.get("cancelled"))
        native_pick._RUNNER = None
        st, _ = self.req("GET", f"/api/browse?path={sub}")
        self.assertEqual(st, 403)

    def test_fixed_roots_pin_and_unpin(self):
        # 固定授权（allowed_roots.txt）：注释 / 不存在的行 / 另一套系统的路径都跳过，
        # 「📌 固定」只接受本进程对话框刚授权过的目录，取消固定只按内容删行。
        from unittest import mock
        d = self.newdir("fixed"); sub = d / "sub"; sub.mkdir()
        (sub / "a.mp3").write_bytes(b"x")
        d0 = self.newdir("fixed0")                 # 文件里本来就有的一个真实目录
        cfg = self.newdir("cfg") / "allowed_roots.txt"
        # 「另一套系统的路径」在当前主机必须保证不存在：Windows 用 Linux 风格挂载路径；
        # 非 Windows（含恰好挂载了 /mnt/music 的 WSL/Linux/Mac）用 Windows 盘符路径——
        # POSIX 下反斜杠是合法文件名字符，该相对路径不会作为已存在目录被解析。
        # 不能硬编码 /mnt/music：它在部分 Linux 开发机上真实存在，会被 fixed_roots() 合法保留。
        foreign = "/mnt/music" if os.name == "nt" else r"C:\nonexistent\foreign-music"
        cfg.write_text(
            "# 注释行\n; 也是注释\n"
            f"{_TMP / 'not_here_anywhere'}\n"
            f"{foreign}\n"
            f"{d0}\n"
            f"{Path.home() / '不存在的目录-回归'}\n",
            encoding="utf-8")
        saved_roots = list(server.ALLOWED_STATIC_ROOTS)
        try:
            with mock.patch.object(server, "FIXED_ROOTS_FILE", cfg), \
                 mock.patch.object(server, "LEGACY_FIXED_ROOTS_FILE", cfg.parent / "legacy-none.txt"):
                self.assertEqual([str(p) for p in server.fixed_roots()], [str(d0.resolve())])
                # 等价于「重启后」：静态根重建时能读到文件里的目录
                self.assertIn(d0.resolve(), server._default_allowed_roots())
                view = server.fixed_roots_view()
                self.assertEqual(len(view), 4, view)
                self.assertTrue(any(v["exists"] for v in view))
                self.assertTrue(any(not v["exists"] for v in view))

                # 页面直接给一个没经过对话框的路径：不能固定
                st, b = self.req("POST", "/api/pick-native", {"op": "pin_root", "path": str(sub)})
                self.assertEqual(st, 400, b)

                with mock.patch.object(native_pick, "available", return_value=True):
                    native_pick._RUNNER = lambda backend, argv: str(d)
                    st, b = self.req("POST", "/api/pick-native", {"op": "grant_root"})
                    self.assertTrue(b.get("ok"), b)
                st, b = self.req("POST", "/api/pick-native", {"op": "pin_root", "path": str(d)})
                self.assertEqual(st, 200, b)
                self.assertTrue(b.get("ok"), b)
                self.assertEqual(cfg.read_text(encoding="utf-8").count(str(d.resolve())), 1)
                # 撤掉 4 小时授权后仍然可读 —— 这时候靠的只有固定授权
                self.req("POST", "/api/pick-native", {"op": "revoke_root", "path": str(d)})
                st, _ = self.req("GET", f"/api/browse?path={sub}")
                self.assertEqual(st, 200)
                st, g = self.req("GET", "/api/picked-roots")
                self.assertIn(str(d.resolve()), [x["path"] for x in g["fixed"]])

                st, b = self.req("POST", "/api/pick-native", {"op": "unpin_root", "path": str(d)})
                self.assertEqual(st, 200, b)
                self.assertTrue(b.get("unpinned"))
                self.assertNotIn(str(d.resolve()), cfg.read_text(encoding="utf-8"))
                self.assertEqual([str(p) for p in server.fixed_roots()], [str(d0.resolve())])
                self.assertFalse(server.fixed_remove_root(d))     # 只减不增：不存在就是 False
                st, _ = self.req("GET", f"/api/browse?path={sub}")
                self.assertEqual(st, 403)
        finally:
            server.ALLOWED_STATIC_ROOTS[:] = saved_roots
            native_pick._RUNNER = None

    @unittest.skipUnless(shutil.which("node"), "简谱排版要 node")
    def test_import_jp_text_conflict_modes(self):
        # 同名谱组已在：默认跳过但带 conflict 标记（前端据此弹「覆盖 / 另存」），
        # onConflict=rename 另存「歌名 (2)」、overwrite 先备份再覆盖。
        text = "H.title: 冲突回归\nH.signature: 1=C5 4/4\n1 2 3 4\n"
        st, b = self.req("POST", "/api/import-jp-text", {"text": text})
        self.assertTrue(b.get("ok"), b)
        st, b = self.req("POST", "/api/import-jp-text", {"text": text})
        self.assertTrue(b.get("skipped"))
        self.assertTrue(b.get("conflict"))
        st, b = self.req("POST", "/api/import-jp-text", {"text": text, "onConflict": "rename"})
        self.assertTrue(b.get("ok"), b)
        self.assertEqual(b.get("song"), "冲突回归 (2)")
        self.assertEqual(b.get("renamedFrom"), "冲突回归")
        st, b = self.req("POST", "/api/import-jp-text", {"text": text, "onConflict": "overwrite"})
        self.assertTrue(b.get("ok"), b)
        self.assertTrue(b.get("backup"))
        st, b = self.req("POST", "/api/import-jp-text", {"text": text, "onConflict": "bogus"})
        self.assertFalse(b.get("ok"))

    def test_audio_source_registry_write_binding(self):
        ext = self.newdir("aud"); f = ext / "n.flac"; f.write_bytes(b"x")
        song = self.song("audsong")
        # 根外无 Grant：未授权与不存在都先判 403（不泄露存在性）
        st, _ = self.req("POST", "/api/audio-source", {"song": song.name, "audio": str(f)})
        self.assertEqual(st, 403)
        st, _ = self.req("POST", "/api/audio-source", {"song": song.name, "audio": str(ext / "missing.flac")})
        self.assertEqual(st, 403)
        # 未绑定 platform/version 的 Grant 不能 registry_write
        g0 = self.grant(roots=[], files=[f], ops=["registry_write"])
        st, _ = self.req("POST", "/api/audio-source", {"song": song.name, "audio": str(f)},
                         headers={"X-Select-Nonce": g0["nonce"]})
        self.assertEqual(st, 403)
        self.assertIn(g0["nonce"], server._SELECTIONS)  # 不消费
        # 正确绑定（经 pick-native 闭环在另一用例覆盖；这里直接签发）
        ver = server._audio_registry_version()
        g = self.grant(roots=[], files=[f], ops=["registry_write"],
                       platform=sys.platform, version=ver, song=str(song))
        st, b = self.req("POST", "/api/audio-source", {"song": song.name, "audio": str(f)},
                         headers={"X-Select-Nonce": g["nonce"]})
        self.assertEqual(st, 200, b)
        self.assertTrue(b.get("ok"))
        self.assertNotIn(g["nonce"], server._SELECTIONS)

    def test_open_authorization(self):
        from unittest import mock
        song = self.song("opensong")
        with mock.patch.object(server.subprocess, "Popen"):  # 不真的弹文件管理器
            st, _ = self.req("POST", "/api/open", {"path": str(song.relative_to(_OUT))})
        self.assertEqual(st, 200)  # ROOT 内
        outside = self.newdir("openout")
        # rel 路径限 ROOT；根外目录走 sourceSong/lrc 或 Grant。直接验证 open_location Grant 校验：
        g = self.grant(roots=[outside], ops=["open_location"])
        self.assertIsNotNone(server.selection_authorize_import(
            g["nonce"], outside, platform=sys.platform, op="open_location"))
        g2 = self.grant(roots=[outside], ops=["read_dir"])
        self.assertIsNone(server.selection_authorize_import(
            g2["nonce"], outside, platform=sys.platform, op="open_location"))

    def test_pick_native_closed_loop_and_validation(self):
        song_a = self.song("pickA"); song_b = self.song("pickB")
        ext = self.newdir("pickext"); audio = ext / "sel.flac"; audio.write_bytes(b"x")
        # op / song 校验
        st, _ = self.req("POST", "/api/pick-native", {"op": "import_source", "song": song_a.name})
        self.assertEqual(st, 400)
        st, _ = self.req("POST", "/api/pick-native", {"op": "registry_write", "song": "../evil"})
        self.assertEqual(st, 403)
        # 无桌面 / 后端不可用
        orig_available = native_pick.available
        native_pick.available = lambda: False
        try:
            st, b = self.req("POST", "/api/pick-native", {"op": "registry_write", "song": song_a.name})
            self.assertEqual(st, 503)
        finally:
            native_pick.available = orig_available
        if not native_pick.available():
            # Linux 缺 zenity/kdialog 时同理：没有后端就没有签发闭环；
            # 跳过而不是注入假后端把它包装成已支持。
            self.skipTest("本机无可用的原生选择对话框后端：签发闭环仅在真有对话框的桌面会话运行")
        # 取消
        native_pick._RUNNER = lambda backend, argv: None
        st, b = self.req("POST", "/api/pick-native", {"op": "registry_write", "song": song_a.name})
        self.assertEqual(st, 200)
        self.assertTrue(b.get("cancelled"))
        # 超时 -> 504，不误报取消
        native_pick._RUNNER = lambda backend, argv: native_pick.PickOutcome("timeout", message="t")
        st, b = self.req("POST", "/api/pick-native", {"op": "registry_write", "song": song_a.name})
        self.assertEqual(st, 504)
        self.assertTrue(b.get("timeout") and not b.get("cancelled"))
        # symlink / 悬空 / 不存在
        real = ext / "real.flac"; real.write_bytes(b"x")
        link = ext / "link.flac"
        try:
            link.symlink_to(real)
            dangling = ext / "dangling.flac"; dangling.symlink_to(ext / "nope.flac")
        except OSError:
            self.skipTest("当前环境不允许 symlink")
        for chosen in (link, dangling, ext / "missing.flac"):
            native_pick._RUNNER = lambda backend, argv, c=chosen: str(c)
            st, b = self.req("POST", "/api/pick-native",
                             {"op": "registry_write", "song": song_a.name})
            self.assertIn(st, (400,), f"{chosen} 应拒绝")
            self.assertFalse(b.get("nonce"))
        # 歌曲 A 选择 -> Grant 绑 A；用于 B 拒绝，用于 A 成功并登记
        native_pick._RUNNER = lambda backend, argv: str(audio)
        st, pick = self.req("POST", "/api/pick-native",
                            {"op": "registry_write", "song": song_a.name})
        self.assertEqual(st, 200, pick)
        nonce, path = pick["nonce"], pick["path"]
        st, _ = self.req("POST", "/api/audio-source",
                         {"song": song_b.name, "audio": path}, {"X-Select-Nonce": nonce})
        self.assertEqual(st, 403)
        self.assertIn(nonce, server._SELECTIONS)  # 歌曲不匹配不消费
        st, b = self.req("POST", "/api/audio-source",
                         {"song": song_a.name, "audio": path}, {"X-Select-Nonce": nonce})
        self.assertEqual(st, 200, b)
        self.assertTrue(b.get("ok"))
        self.assertNotIn(nonce, server._SELECTIONS)

    def test_security_headers_on_dynamic_response(self):
        st, _ = self.req("GET", "/api/songs")
        self.assertEqual(st, 200)
        # req() 不回传响应头，用一次原始请求确认无破坏纵深头确实发出
        with urllib.request.urlopen(urllib.request.Request(
                f"http://127.0.0.1:{PORT}/api/songs", headers={"Host": f"127.0.0.1:{PORT}"})) as r:
            self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertIn("frame-ancestors", r.headers.get("Content-Security-Policy", ""))
            self.assertEqual(r.headers.get("X-Frame-Options"), "SAMEORIGIN")
            self.assertEqual(r.headers.get("Referrer-Policy"), "no-referrer")

    def test_next_frontend_routes_readonly(self):
        # 新版前端静态托管：/next/ 同源读取构建产物，带缓存头与安全头，禁止路径穿越。
        base_url = f"http://127.0.0.1:{PORT}"
        host = {"Host": f"127.0.0.1:{PORT}"}
        for entry in ("/next/", "/next"):
            with urllib.request.urlopen(urllib.request.Request(
                    f"{base_url}{entry}", headers=host)) as r:
                self.assertEqual(r.status, 200, entry)
                self.assertIn("/next/assets/", r.read().decode("utf-8"))
        with urllib.request.urlopen(urllib.request.Request(
                f"{base_url}/next/", headers=host)) as r:
            self.assertEqual(r.headers.get("Content-Type"), "text/html; charset=utf-8")
            self.assertEqual(r.headers.get("Cache-Control"), "no-store")
            self.assertIn("frame-ancestors", r.headers.get("Content-Security-Policy", ""))
            html = r.read().decode("utf-8")
        m = re.search(r'src="(/next/assets/[^"]+\.js)"', html)
        self.assertIsNotNone(m, html[:300])
        asset = m.group(1)
        with urllib.request.urlopen(urllib.request.Request(
                f"{base_url}{asset}", headers=host)) as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.headers.get("Content-Type"), "text/javascript; charset=utf-8")
            self.assertIn("immutable", r.headers.get("Cache-Control", ""))
            self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertIsNone(r.headers.get("Access-Control-Allow-Origin"))
            self.assertGreater(len(r.read()), 100)
        for bad in ("/next/%2e%2e/server.py",
                    "/next/assets/%2e%2e/%2e%2e/server.py",
                    "/next/assets/..%5c..%5cserver.py",
                    "/next/assets/missing.js",
                    "/next/nope"):
            st, _ = self.req("GET", bad)
            self.assertEqual(st, 404, bad)

    def test_default_new_ui_and_legacy_entry(self):
        # 根路径默认进新版；查询参数保留；旧界面仍保留在 /legacy/ 并在设置页给出入口。
        base_url = f"http://127.0.0.1:{PORT}"
        host = {"Host": f"127.0.0.1:{PORT}"}

        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        opener = urllib.request.build_opener(_NoRedirect)
        for entry, want in (("/", "/next/"),
                            ("/index.html", "/next/"),
                            ("/?song=a%20b&view=edit", "/next/?song=a%20b&view=edit")):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                opener.open(urllib.request.Request(f"{base_url}{entry}", headers=host))
            e = cm.exception
            self.assertEqual(e.code, 302, entry)
            self.assertEqual(e.headers.get("Location"), want, entry)
            self.assertEqual(e.headers.get("Cache-Control"), "no-store", entry)

        for entry in ("/legacy", "/legacy/", "/legacy/index.html"):
            with urllib.request.urlopen(urllib.request.Request(
                    f"{base_url}{entry}", headers=host)) as r:
                self.assertEqual(r.status, 200, entry)
                self.assertEqual(r.headers.get("Content-Type"), "text/html; charset=utf-8")
                self.assertEqual(r.headers.get("Cache-Control"), "no-store")
                self.assertIn("frame-ancestors", r.headers.get("Content-Security-Policy", ""))
                html = r.read().decode("utf-8")
            self.assertIn('href="/next/"', html, "旧界面设置页应有新版入口")
            self.assertIn('href="/legacy/"', html, "旧界面设置页应有旧版入口")

    def test_upload_oversize_rejected_and_small_ok(self):
        # 超大 Content-Length：服务端不读 body 直接 413 并关连接（HTTP/1.0）。
        s = socket.create_connection(("127.0.0.1", PORT), timeout=10)
        try:
            head = (f"POST /api/upload HTTP/1.0\r\nHost: 127.0.0.1:{PORT}\r\n"
                    f"Origin: http://127.0.0.1:{PORT}\r\nX-Filename: big.mp3\r\n"
                    f"Content-Type: application/octet-stream\r\n"
                    f"Content-Length: {server.UPLOAD_MAX_BYTES + 1}\r\n\r\n")
            s.sendall(head.encode())
            data = b""
            while True:
                chunk = s.recv(4096)
                if not chunk:
                    break
                data += chunk
            self.assertTrue(data.startswith(b"HTTP/1.0 413"), data[:40])
        finally:
            s.close()
        # 正常小上传仍成功并落到 .uploads（保留 上传→返回 path 衔接）。
        name = f"reg_{uuid.uuid4().hex[:8]}.mp3"
        body = b"ID3" + b"0" * 256
        r = urllib.request.Request(
            f"http://127.0.0.1:{PORT}/api/upload", data=body, method="POST",
            headers={"Host": f"127.0.0.1:{PORT}", "Origin": f"http://127.0.0.1:{PORT}",
                     "X-Filename": name, "Content-Type": "application/octet-stream"})
        with urllib.request.urlopen(r) as resp:
            st = resp.status
            b = json.loads(resp.read().decode())
        self.assertEqual(st, 200)
        self.assertTrue(b.get("ok") and b.get("path"))
        self.assertTrue(Path(b["path"]).is_file())

    def test_upload_strict_length_and_early_eof(self):
        def raw(payload: bytes, shutdown_wr: bool = False) -> bytes:
            s = socket.create_connection(("127.0.0.1", PORT), timeout=10)
            try:
                s.sendall(payload)
                if shutdown_wr:
                    try:
                        s.shutdown(socket.SHUT_WR)  # 半关闭写：服务端读到 EOF，但仍可读错误响应
                    except OSError:
                        pass
                data = b""
                try:
                    while True:
                        c = s.recv(4096)
                        if not c:
                            break
                        data += c
                except OSError:
                    pass
                return data
            finally:
                s.close()

        base = (f"Host: 127.0.0.1:{PORT}\r\nOrigin: http://127.0.0.1:{PORT}\r\n"
                f"Content-Type: application/octet-stream\r\n")
        # 缺失 Content-Length -> 400
        d = raw(f"POST /api/upload HTTP/1.0\r\n{base}X-Filename: m.mp3\r\n\r\n".encode())
        self.assertTrue(d.startswith(b"HTTP/1.0 400"), d[:40])
        # 重复 Content-Length -> 400
        d = raw((f"POST /api/upload HTTP/1.0\r\n{base}X-Filename: m.mp3\r\n"
                 f"Content-Length: 10\r\nContent-Length: 10\r\n\r\n").encode())
        self.assertTrue(d.startswith(b"HTTP/1.0 400"), d[:40])
        # 提前 EOF：声明 4096，只发几十字节后半关闭；不返回成功、不留残文件。
        name = f"partial_{uuid.uuid4().hex[:8]}.mp3"
        head = (f"POST /api/upload HTTP/1.0\r\n{base}X-Filename: {name}\r\n"
                f"Content-Length: 4096\r\n\r\n").encode()
        d = raw(head + b"ID3" + b"0" * 40, shutdown_wr=True)
        self.assertTrue(d.startswith(b"HTTP/1.0 400"), d[:60])
        self.assertFalse((_OUT / ".uploads" / name).exists(), "提前断开的残文件必须删除")

    def test_svg_inline_csp_other_types_and_download(self):
        from urllib.parse import quote, urlencode
        song = self.song("svgdl")
        grp = song / "固定调简谱"
        grp.mkdir(parents=True, exist_ok=True)
        svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><text>x</text></svg>'
        (grp / "score.svg").write_text(svg, encoding="utf-8")
        (song / "t.wav").write_bytes(b"RIFF\x00\x00WAVE")

        def hget(url_path: str):
            req = urllib.request.Request(
                f"http://127.0.0.1:{PORT}{url_path}",
                headers={"Host": f"127.0.0.1:{PORT}"})
            with urllib.request.urlopen(req) as r:
                return r.status, r.headers, r.read()

        strict = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        # 1) 内联 SVG（/media 谱面）：严格 CSP + 既有纵深头
        media_svg = quote(f"/media/{song.name}/固定调简谱/score.svg", safe="/")
        st, hdr, body = hget(media_svg)
        self.assertEqual(st, 200)
        self.assertTrue(hdr.get("Content-Type", "").startswith("image/svg+xml"))
        self.assertEqual(hdr.get("Content-Security-Policy"), strict)
        self.assertEqual(hdr.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(hdr.get("X-Frame-Options"), "SAMEORIGIN")
        self.assertIn(b"<svg", body)
        # 2) JSON / HTML / 音频：不受严格策略影响，仍是 frame-ancestors
        _, hj, _ = hget("/api/songs")
        self.assertEqual(hj.get("Content-Security-Policy"), "frame-ancestors 'self'")
        _, hh, _ = hget("/")
        self.assertTrue(hh.get("Content-Type", "").startswith("text/html"))
        self.assertEqual(hh.get("Content-Security-Policy"), "frame-ancestors 'self'")
        wav_path = quote(f"/media/{song.name}/t.wav", safe="/")
        _, hw, _ = hget(wav_path)
        self.assertTrue(hw.get("Content-Type", "").startswith("audio/"))
        self.assertEqual(hw.get("Content-Security-Policy"), "frame-ancestors 'self'")
        # 3) 下载：仍走 attachment（_download_headers），不被内联严格 CSP 分支改变
        qs = urlencode({"name": song.name, "group": "固定调简谱", "file": "score.svg"})
        st, hd, dlbody = hget("/download?" + qs)
        self.assertEqual(st, 200)
        self.assertTrue((hd.get("Content-Disposition") or "").startswith("attachment"))
        self.assertIn(b"<svg", dlbody)


class TestPickedAudioAllow(Base):
    """本机对话框选过的音频：文件 + 所在目录进 TTL 白名单，不用再配 JP_ALLOWED_ROOTS。"""

    def tearDown(self) -> None:
        server._PICKED.clear()
        super().tearDown()

    def test_containment_and_expiry(self):
        d = self.newdir("picked"); (d / "sub").mkdir()
        f = d / "song.mp3"; f.write_bytes(b"x")
        sib = self.newdir("pickedSib")
        server.picked_allow_file(f)
        self.assertTrue(server.picked_allowed(f))
        self.assertTrue(server.picked_allowed(d))                  # 所在目录（浏览要用）
        self.assertTrue(server.picked_allowed(d / "sub"))           # 目录子树
        self.assertFalse(server.picked_allowed(sib))                # 不在目录内
        self.assertFalse(server.picked_allowed(d.parent))           # 不向上扩展祖先
        # 过期即失效
        for k in list(server._PICKED):
            _, is_dir = server._PICKED[k]
            server._PICKED[k] = (time.monotonic() - 1, is_dir)
        self.assertFalse(server.picked_allowed(f))
        self.assertFalse(server.picked_allowed(d))

    def test_cap_evicts_oldest(self):
        for i in range(server._PICKED_MAX + 4):
            server.picked_allow_file(_TMP / f"cap{i}.mp3")
        self.assertLessEqual(len(server._PICKED), server._PICKED_MAX)

    def test_pick_native_transcribe_audio_grants_browse_and_preview(self):
        ext = self.newdir("trpick"); audio = ext / "song with 空格.mp3"
        audio.write_bytes(b"x")
        self.assertEqual(self.req("GET", f"/api/browse?path={ext}")[0], 403)  # 基线：根外
        # 后端不可用：明确 503 + 指路，不授权
        orig = native_pick.available
        native_pick.available = lambda: False
        try:
            st, b = self.req("POST", "/api/pick-native", {"op": "transcribe_audio"})
            self.assertEqual(st, 503)
            self.assertIn("JP_ALLOWED_ROOTS", b.get("error", ""))
        finally:
            native_pick.available = orig
        if not native_pick.available():
            self.skipTest("本机无可用的原生选择对话框后端")
        # 非音频扩展名：拒绝，且不顺带授权目录
        txt = ext / "note.txt"; txt.write_text("x", encoding="utf-8")
        native_pick._RUNNER = lambda backend, argv: str(txt)
        self.assertEqual(self.req("POST", "/api/pick-native", {"op": "transcribe_audio"})[0], 400)
        self.assertEqual(self.req("GET", f"/api/browse?path={ext}")[0], 403)
        # 取消：200 + cancelled
        native_pick._RUNNER = lambda backend, argv: None
        st, b = self.req("POST", "/api/pick-native", {"op": "transcribe_audio"})
        self.assertEqual(st, 200)
        self.assertTrue(b.get("cancelled"))
        # 正常选择：不签发 nonce，落地即可浏览同目录、可试听
        native_pick._RUNNER = lambda backend, argv: str(audio)
        st, b = self.req("POST", "/api/pick-native", {"op": "transcribe_audio"})
        self.assertEqual(st, 200, b)
        self.assertTrue(b.get("ok"))
        self.assertNotIn("nonce", b)
        st, lst = self.req("GET", f"/api/browse?path={ext}")
        self.assertEqual(st, 200)
        self.assertIn("song with 空格.mp3", lst.get("files", []))
        url = f"http://127.0.0.1:{PORT}/preview?path={urllib.parse.quote(str(audio))}"
        with urllib.request.urlopen(urllib.request.Request(
                url, headers={"Host": f"127.0.0.1:{PORT}"})) as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.read(), b"x")


if __name__ == "__main__":
    unittest.main(verbosity=2)
