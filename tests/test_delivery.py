import json
import sqlite3
import tarfile
import sys
from pathlib import Path
from uuid import uuid4

from tools.package_release import package
from backend.manage import main as manage_main
import pytest


def test_release_contains_only_server_files(tmp_path):
    artifact = package(tmp_path / "server.tar.gz")
    with tarfile.open(artifact) as archive:
        names = archive.getnames()
        assert "frontend/index.html" in names
        assert "backend/main.py" in names
        assert "deploy/nginx.conf.example" in names
        assert "requirements.lock" in names
        forbidden = ("data/", "backup/", "dist/", "手机版/", ".venv", "seed_data", "tests/", ".git/")
        assert not any(name.startswith(forbidden) for name in names)
        assert ".env" not in names and "main.py" not in names
        assert all(not name.startswith("/") and ".." not in Path(name).parts for name in names)


def test_backup_failure_aborts_destructive_operation(logged, monkeypatch):
    def unavailable(*args, **kwargs):
        raise OSError("simulated disk full")

    body = {"request_id": uuid4().hex, "revision": 0,
            "record": {"distance": 100, "datetime": "2026-10-20T10:00"}}
    assert logged.post("/api/records", json=body).status_code == 201
    monkeypatch.setattr(logged.app.state.database, "backup", unavailable)
    response = logged.post("/api/clear", json={"request_id": uuid4().hex, "revision": 1,
                                              "confirmation": "确认清空"})
    assert response.status_code == 503
    assert "simulated disk full" not in response.text
    assert logged.get("/api/state").json()["summary"]["distance"] == "100.00"


def test_session_cookie_is_not_stored_verbatim(logged):
    raw = logged.cookies.get("swim_session")
    with logged.app.state.database.transaction() as connection:
        session = connection.execute("SELECT token_hash FROM sessions").fetchone()[0]
        password = connection.execute("SELECT password_hash FROM users").fetchone()[0]
    assert raw != session and len(session) == 64
    assert password.startswith("$argon2id$")


def test_source_files_and_assets_are_served_without_external_scripts(logged):
    response = logged.get("/")
    assert response.status_code == 200
    assert '<script src="./assets/app.js" defer>' in response.text
    assert "seed_data" not in response.text and "<style>" not in response.text
    css = logged.get("/assets/app.css")
    assert css.status_code == 200
    assert "nosniff" in css.headers["x-content-type-options"]


@pytest.mark.parametrize("command", ["backup", "check", "reset-password"])
def test_admin_does_not_create_empty_database_for_wrong_directory(tmp_path, monkeypatch, command):
    directory = tmp_path / "missing"
    monkeypatch.setenv("SWIM_DATA_DIR", str(directory))
    arguments = ["manage", command] + (["owner"] if command == "reset-password" else [])
    monkeypatch.setattr(sys, "argv", arguments)
    with pytest.raises(SystemExit) as error:
        manage_main()
    assert error.value.code == 1
    assert not directory.exists()


def test_admin_check_can_inspect_selected_database_readonly(logged, monkeypatch, capsys):
    target = logged.app.state.settings.database
    monkeypatch.setattr(sys, "argv", ["manage", "check", "--database", str(target)])
    manage_main()
    output = capsys.readouterr().out
    assert "integrity: ok" in output and "total_distance: 0.00" in output
