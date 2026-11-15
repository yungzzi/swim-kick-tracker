"""Exercise the Compose deployment with disposable data and a loopback port."""
import json
import os
import socket
import subprocess
import sys
from http.cookiejar import CookieJar
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener
from uuid import uuid4


def main(image):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    base = origin + "/swim-kick-tracker"
    project = "swim-smoke-" + uuid4().hex[:8]
    client = build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))
    password = "test-only-" + uuid4().hex

    def request(path, data=None, csrf=None, expected=200):
        headers = {"Origin": origin, "Content-Type": "application/json"}
        if csrf:
            headers["X-CSRF-Token"] = csrf
        body = json.dumps(data).encode() if data is not None else None
        try:
            with client.open(Request(base + path, data=body, headers=headers), timeout=5) as response:
                assert response.status == expected
                return response.read()
        except HTTPError as error:
            if error.code != expected:
                raise

    with TemporaryDirectory(prefix="swim-docker-smoke-") as temp:
        data = Path(temp, "database")
        data.mkdir()
        uid = getattr(os, "getuid", lambda: 0)()
        gid = getattr(os, "getgid", lambda: 0)()
        if uid == 0:
            uid, gid = 10001, 10001
            if hasattr(os, "chown"):
                os.chown(data, uid, gid)
        env = dict(os.environ, SWIM_IMAGE=image, SWIM_PUBLIC_URL=origin,
                   SWIM_BASE_PATH="/swim-kick-tracker", SWIM_HOST_DATA=str(data),
                   SWIM_HOST_PORT=str(port), SWIM_UID=str(uid), SWIM_GID=str(gid),
                   SWIM_TRUSTED_PROXY="127.0.0.1")

        def compose(*args, **kwargs):
            return subprocess.run(["docker", "compose", "-p", project, *args], env=env,
                                  check=True, **kwargs)

        def manage(*args, **kwargs):
            return compose("run", "--rm", "--no-deps", "--pull", "never", "-T",
                           "tracker", "python", "-m", "backend.manage", *args, **kwargs)

        try:
            manage("create-user", "smoke", input=f"{password}\n{password}\n".encode())
            compose("up", "-d", "--wait", "--wait-timeout", "60", "--pull", "never")
            assert b"assets/app.js" in request("/")
            assert request("/assets/app.js")
            request("/api/state", expected=401)
            login = json.loads(request("/api/login", {"username": "smoke", "password": password}))
            record = {"revision": 0, "request_id": uuid4().hex,
                      "record": {"distance": "150", "datetime": "2026-11-15T20:00"}}
            request("/api/records", record, expected=403)
            request("/api/records", record, login["csrf_token"], expected=201)
            compose("up", "-d", "--force-recreate", "--wait", "--wait-timeout", "60",
                    "--pull", "never")
            assert json.loads(request("/api/state"))["summary"]["distance"] == "150.00"
            manage("backup", "--keep", "30")
            backup = next((data / "backups").glob("backup-*.sqlite3"))
            target = "/var/lib/swim-kick-tracker"
            manage("restore", f"{target}/backups/{backup.name}", f"{target}/recovered.sqlite3")
            result = manage("check", "--database", f"{target}/recovered.sqlite3",
                            capture_output=True, text=True, encoding="utf-8")
            assert "integrity: ok" in result.stdout and "total_distance: 150.00" in result.stdout
            print("Compose login, CSRF, write, recreation, backup and restore passed")
        finally:
            compose("down")


if __name__ == "__main__":
    main(sys.argv[1])
