import sys

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.manage import set_owner
from tools import run_local


@pytest.mark.parametrize("host", ["10.70.162.228", "172.16.1.2", "192.168.43.123"])
def test_private_http_requires_explicit_opt_in(tmp_path, host):
    with pytest.raises(ValueError):
        Settings(tmp_path, f"http://{host}:8001")
    assert not Settings(tmp_path, f"http://{host}:8001", allow_lan_http=True).secure


@pytest.mark.parametrize("host", ["0.0.0.0", "1.1.1.1", "100.64.0.1", "169.254.1.2",
                                 "192.0.2.1", "example.com", "[fd00::1]"])
def test_opt_in_does_not_allow_other_http_addresses(tmp_path, host):
    with pytest.raises(ValueError):
        Settings(tmp_path, f"http://{host}:8001", allow_lan_http=True)


def test_lan_environment_defaults_off(tmp_path, monkeypatch):
    monkeypatch.setenv("SWIM_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("SWIM_PUBLIC_URL", "http://192.168.43.123:8001")
    monkeypatch.delenv("SWIM_ALLOW_LAN_HTTP", raising=False)
    with pytest.raises(ValueError):
        Settings.from_env()
    monkeypatch.setenv("SWIM_ALLOW_LAN_HTTP", "1")
    assert Settings.from_env().allow_lan_http


@pytest.mark.parametrize("lan_ip", [None, "192.168.43.123"])
def test_launcher_selects_only_explicit_interface(tmp_path, monkeypatch, lan_ip):
    import uvicorn

    observed = {}
    monkeypatch.setattr(run_local, "ROOT", tmp_path)
    monkeypatch.setenv("SWIM_ALLOW_LAN_HTTP", "1")
    monkeypatch.setenv("SWIM_PUBLIC_URL", "http://10.1.2.3:9000")
    monkeypatch.setenv("SWIM_BASE_PATH", "/leftover-production-path")
    arguments = ["run_local.py", "--port", "8001"]
    if lan_ip:
        arguments += ["--lan-ip", lan_ip]
    monkeypatch.setattr(sys, "argv", arguments)
    monkeypatch.setattr(uvicorn, "run", lambda app, **options: observed.update(app=app, **options))
    run_local.main()
    assert observed["host"] == (lan_ip or "127.0.0.1")
    assert observed["app"].state.settings.allow_lan_http == bool(lan_ip)
    assert observed["app"].state.settings.public_url == f"http://{lan_ip or '127.0.0.1'}:8001"
    assert observed["app"].state.settings.base_path == ""


def test_lan_login_write_and_origin_guards(tmp_path):
    settings = Settings(tmp_path, "http://192.168.43.123:8001", allow_lan_http=True)
    app = create_app(settings)
    with TestClient(app, base_url=settings.public_url) as client:
        set_owner(app.state.database, "owner", "test-password-12345")
        assert client.get("/api/state").status_code == 401
        credentials = {"username": "owner", "password": "test-password-12345"}
        assert client.post("/api/login", json=credentials).status_code == 403
        client.headers["Origin"] = settings.public_url
        login = client.post("/api/login", json=credentials)
        assert login.status_code == 200
        assert "httponly" in login.headers["set-cookie"].lower()
        assert "secure;" not in login.headers["set-cookie"].lower()
        body = {"revision": 0, "request_id": "lan-test-create-150", "record": {
            "distance": "150.00", "datetime": "2026-10-18T00:00:00"}}
        assert client.post("/api/records", json=body).status_code == 403
        client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
        assert client.post("/api/records", json=body, headers={"Origin": "http://127.0.0.1:8000"}).status_code == 403
        assert client.get("/api/state", headers={"Host": "other.example"}).status_code == 400
        assert client.get("/api/state").json()["summary"]["record_count"] == 0
        assert client.post("/api/records", json=body).status_code == 201
        assert client.get("/api/state").json()["summary"]["distance"] == "150.00"
