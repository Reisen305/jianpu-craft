"""问一下某个 127.0.0.1 端口上是不是本服务。

启动脚本用：`.port` 只记得端口，谁在答那个端口它并不知道——可能是另一个本服务实例，
也可能是别的程序，还可能是旧版本（没有 /api/ping）。只看「端口有人监听」会误判，
所以这里按 /api/ping 回的 app 字段认人。

两种用法：

    python server_probe.py PORT
        OURS <pid>   本服务在答（可以只开浏览器，不再起第二份）
        OTHER        有 HTTP 服务在答，但不是本服务
        NONE         没人监听

    python server_probe.py --open-when-ready PORT [超时秒]
        起服务之前先挂上：等这个端口真答出 /api/ping 之后再打开浏览器，
        超时（默认 20 秒）就放弃、不打开——绑不上端口的实例不该把浏览器拉起来。
"""

import json
import sys
import time
import urllib.error
import urllib.request
import webbrowser

APP = "jianpu-craft"


def probe(port: int, timeout: float = 1.5) -> tuple[str, dict | None]:
    url = f"http://127.0.0.1:{port}/api/ping"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            body = json.loads(r.read().decode("utf-8", "replace") or "{}")
    except urllib.error.HTTPError:
        # 有东西在听、但没这个接口（旧版本或别的程序）
        return "OTHER", None
    except Exception:
        return "NONE", None
    if isinstance(body, dict) and body.get("app") == APP:
        return "OURS", body
    return "OTHER", body


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[0] == "--open-when-ready":
        port = int(argv[1])
        limit = float(argv[2]) if len(argv) > 2 else 20.0
        deadline = time.time() + limit
        while time.time() < deadline:
            state, _ = probe(port, timeout=1.0)
            if state == "OURS":
                webbrowser.open(f"http://127.0.0.1:{port}/")
                print(f"opened http://127.0.0.1:{port}/")
                return 0
            if state == "OTHER":
                print(f"port {port} answers, but it is not {APP}; not opening the browser")
                return 1
            time.sleep(0.4)
        print(f"no {APP} answer on port {port} within {limit:g}s; not opening the browser")
        return 1

    if not argv:
        print("NONE")
        return 1
    state, body = probe(int(argv[0]))
    if state == "OURS":
        print(f"OURS {body.get('pid')}")
    else:
        print(state)
    return 0 if state == "OURS" else (2 if state == "OTHER" else 1)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
