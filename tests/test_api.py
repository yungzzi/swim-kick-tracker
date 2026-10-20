import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.database import Database, read_records
from backend.main import create_app
from backend.manage import restore_to, set_owner
from backend.schemas import Record
from backend.service import import_document, summary
from tests.conftest import PASSWORD


def mutation(client, **extra):
    return {"revision": client.get("/api/state").json()["revision"],
            "request_id": uuid4().hex, **extra}


def add(client, value="300.00", when="2026-10-20T19:30:00", **extra):
    record = {"distance": value, "datetime": when, **extra}
    return client.post("/api/records", json=mutation(client, record=record))


def legacy_document():
    return {"total_distance": 2800, "first_run": False, "logs": [
        {"operation": "首次设置初始距离", "change_value": 2600, "time": "2026-05-06 22:57:11"},
        {"operation": "录入本次打腿距离", "change_value": 300, "time": "2026-06-01 09:00:00"},
        {"operation": "手动修改总距离", "change_value": -100, "time": "2026-06-02 09:00:00"},
    ]}


def test_authentication_csrf_origin_and_logout(client):
    assert client.get("/api/state").status_code == 401
    assert client.get("/api/export").status_code == 401
    wrong = client.post("/api/login", json={"username": "owner", "password": "wrong"})
    assert wrong.status_code == 401
    assert "wrong" not in wrong.text
    response = client.post("/api/login", json={"username": "owner", "password": PASSWORD})
    assert response.status_code == 200
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=strict" in cookie
    assert "password" not in response.text
    assert client.post("/api/logout", json={}).status_code == 403
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    assert client.post("/api/logout", json={}, headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/logout", json={}, headers={"Origin": "null"}).status_code == 403
    token = client.cookies.get("swim_session")
    assert client.post("/api/logout", json={}).status_code == 200
    client.cookies.set("swim_session", token)
    assert client.get("/api/state").status_code == 401


def test_session_expiry_and_password_reset(logged):
    with logged.app.state.database.transaction(write=True) as connection:
        connection.execute("UPDATE sessions SET expires_at=1")
    assert logged.get("/api/state").status_code == 401
    login = logged.post("/api/login", json={"username": "owner", "password": PASSWORD})
    assert login.status_code == 200
    set_owner(logged.app.state.database, "owner", "new-password-12345", reset=True)
    assert logged.get("/api/state").status_code == 401
    assert logged.post("/api/login", json={"username": "owner", "password": PASSWORD}).status_code == 401


def test_login_throttle_persists(client):
    for _ in range(10):
        assert client.post("/api/login", json={"username": "owner", "password": "bad"}).status_code == 401
    response = client.post("/api/login", json={"username": "owner", "password": PASSWORD})
    assert response.status_code == 429
    assert response.headers["retry-after"] == "900"


def test_add_edit_delete_undo_and_idempotent_retry(logged):
    body = mutation(logged, record={"distance": "0.10", "datetime": "2026-10-20T19:30"})
    response = logged.post("/api/records", json=body)
    assert response.status_code == 201
    record = response.json()["records"][0]
    assert record["distance"] == "0.10"
    retry = logged.post("/api/records", json=body)
    assert retry.status_code == 201
    assert retry.json()["summary"]["record_count"] == 1
    assert retry.json()["revision"] == 1
    changed_body = {**body, "record": {**body["record"], "distance": "500"}}
    assert logged.post("/api/records", json=changed_body).status_code == 409
    edit = logged.put(f"/api/records/{record['id']}", json=mutation(
        logged, record={**record, "distance": "0.20", "note": "修改"}))
    assert edit.status_code == 200
    assert edit.json()["summary"]["distance"] == "0.20"
    deleted = logged.request("DELETE", f"/api/records/{record['id']}", json=mutation(logged))
    assert deleted.json()["summary"]["record_count"] == 0
    for expected in ("0.20", "0.10", "0.00"):
        result = logged.post("/api/undo", json=mutation(logged))
        assert result.status_code == 200
        assert result.json()["summary"]["distance"] == expected
    assert logged.post("/api/undo", json=mutation(logged)).status_code == 409


@pytest.mark.parametrize("value", [0, -1, "0.001", "NaN", "Infinity", True, None, "1000000001"])
def test_invalid_distance_does_not_change_data(logged, value):
    assert add(logged, value).status_code == 422
    assert logged.get("/api/state").json()["revision"] == 0


@pytest.mark.parametrize("when", ["2026-02-30T10:00", "2026-13-01T10:00", "not a date", "2026-01-01"])
def test_invalid_date_rejected(logged, when):
    assert add(logged, when=when).status_code == 422


def test_precision_timezone_and_summary_boundaries(logged):
    assert add(logged, "0.10", "2026-01-01T00:30:00+08:00").status_code == 201
    assert add(logged, "0.20", "2025-12-31T16:40:00Z").status_code == 201
    result = logged.get("/api/state?group_by=week").json()
    assert result["summary"]["distance"] == "0.30"
    assert result["groups"][0]["key"] == "2026-W01"
    assert all(r["datetime"].startswith("2026-01-01") for r in result["records"])
    records = [Record(distance="300", datetime="2025-12-31T23:00").stored()]
    result = summary(records, datetime.fromisoformat("2026-01-01T10:00"))
    assert result["week"]["distance"] == "300.00"
    assert result["month"]["distance"] == "0.00"
    assert len(result["months"]) == 12 and len(result["weeks"]) == 12
    assert result["months"][-1]["key"] == "2026-01"


def test_conflicting_devices_and_missing_record(logged):
    stale = mutation(logged, record={"distance": 500, "datetime": "2026-10-20T20:00"})
    assert add(logged).status_code == 201
    assert logged.post("/api/records", json=stale).status_code == 409
    assert logged.request("DELETE", "/api/records/missing", json=mutation(logged)).status_code == 404
    assert logged.get("/api/state").json()["summary"]["distance"] == "300.00"


def test_import_preview_commit_export_and_clear(logged):
    document = legacy_document()
    preview = logged.post("/api/import/preview", json={"document": document})
    assert preview.status_code == 200
    details = preview.json()
    assert details["record_count"] == 3 and details["training_count"] == 1
    assert details["balance_count"] == 1 and details["adjustment_count"] == 1
    assert details["distance"] == "2800.00"
    assert logged.get("/api/state").json()["summary"]["record_count"] == 0
    body = mutation(logged, document=document, preview_hash=details["preview_hash"])
    assert logged.post("/api/import", json={**body, "preview_hash": "a" * 64}).status_code == 409
    imported = logged.post("/api/import", json=body)
    assert imported.status_code == 200
    assert imported.json()["summary"]["distance"] == "2800.00"
    exported = logged.get("/api/export")
    assert "swim-data-backup-" in exported.headers["content-disposition"]
    assert exported.json()["version"] == 2
    assert "password" not in exported.text and "csrf" not in exported.text
    records, _ = import_document(exported.json())
    assert sum(r["distance_cm"] for r in records) == 280000
    assert logged.post("/api/clear", json=mutation(logged, confirmation="yes")).status_code == 422
    cleared = logged.post("/api/clear", json=mutation(logged, confirmation="确认清空"))
    assert cleared.status_code == 200 and cleared.json()["summary"]["record_count"] == 0
    assert len(list((logged.app.state.settings.data_dir / "backups").glob("before-clear-*.sqlite3"))) == 1
    undo = logged.post("/api/undo", json=mutation(logged))
    assert undo.json()["summary"]["distance"] == "2800.00"


def test_reject_damaged_duplicate_and_inconsistent_imports(logged):
    documents = [
        {"records": [{"id": "same", "distance": 1, "datetime": "2026-10-20T10:00"}] * 2},
        {"records": [{"distance": 1, "datetime": "2026-02-30T10:00"}]},
        {"logs": [{"time": "2026-10-20T10:00"}]},
        {"logs": [None]},
        {"version": 999, "records": []},
        {**legacy_document(), "total_distance": 9999},
        {"records": [False]},
        {"records": [{"distance": "NaN", "datetime": "2026-10-20T10:00"}]},
    ]
    for document in documents:
        response = logged.post("/api/import/preview", json={"document": document})
        assert response.status_code == 422, response.text
    assert logged.get("/api/state").json()["revision"] == 0


def test_import_requires_current_revision(logged):
    preview = logged.post("/api/import/preview", json={"document": legacy_document()}).json()
    assert add(logged).status_code == 201
    body = {"revision": preview["revision"], "request_id": uuid4().hex,
            "document": legacy_document(), "preview_hash": preview["preview_hash"]}
    assert logged.post("/api/import", json=body).status_code == 409
    assert logged.get("/api/state").json()["summary"]["distance"] == "300.00"


def test_persistence_restart_backup_restore_and_private_paths(logged, tmp_path):
    assert add(logged, "321.23").status_code == 201
    database = logged.app.state.database
    backup = database.backup()
    restored = restore_to(backup, tmp_path / "restored.sqlite3")
    with sqlite3.connect(restored) as connection:
        assert connection.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert connection.execute("SELECT distance_cm FROM records").fetchone()[0] == 32123
        assert connection.execute("SELECT COUNT(*) FROM sessions").fetchone()[0] == 0
    with pytest.raises(ValueError):
        restore_to(backup, restored)
    restarted = create_app(logged.app.state.settings)
    with TestClient(restarted, base_url=logged.app.state.settings.public_url) as other:
        other.cookies.update(logged.cookies)
        response = other.get("/api/state")
        assert response.status_code == 200
        assert response.json()["summary"]["distance"] == "321.23"
        for path in ("/data/swim.sqlite3", "/backup/swim_data.json", "/seed_data.js", "/.env", "/docs"):
            assert other.get(path).status_code == 404


def test_request_policy_size_limit_and_host(logged):
    home = logged.get("/")
    assert home.status_code == 200 and '/assets/app.js' in home.text
    assert logged.get("/assets/app.js").status_code == 200
    assert logged.get("/assets/../../backend/main.py").status_code == 404
    assert logged.get("/api/health", headers={"Host": "evil.example"}).status_code == 400
    assert logged.get("/api/state").headers["cache-control"] == "no-store"
    assert "frame-ancestors 'none'" in logged.get("/api/health").headers["content-security-policy"]
    assert logged.post("/api/logout", content="{}", headers={"Content-Type": "text/plain"}).status_code == 415
    oversized = logged.post("/api/import/preview", content=b" " * (2 * 1024 * 1024 + 1),
                            headers={"Content-Type": "application/json"})
    assert oversized.status_code == 413


def test_production_cookie_secure_and_settings(tmp_path):
    settings = Settings(tmp_path / "prod", "https://example.com")
    with TestClient(create_app(settings), base_url=settings.public_url) as client:
        set_owner(client.app.state.database, "owner", PASSWORD)
        response = client.post("/api/login", json={"username": "owner", "password": PASSWORD},
                               headers={"Origin": settings.public_url})
        assert "__Host-swim_session=" in response.headers["set-cookie"]
        assert "Secure" in response.headers["set-cookie"]
        assert "strict-transport-security" in response.headers
    with pytest.raises(ValueError):
        Settings(tmp_path, "http://example.com")
    with pytest.raises(ValueError):
        Settings(tmp_path, "https://example.com/path")


def test_atomic_concurrent_writes(logged):
    bodies = [mutation(logged, record={"distance": 300, "datetime": "2026-10-20T10:00"})
              for _ in range(2)]
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda body: logged.post("/api/records", json=body), bodies))
    assert sorted(response.status_code for response in responses) == [201, 409]
    assert logged.get("/api/state").json()["summary"]["record_count"] == 1


def test_undo_bounded_to_fifty_operations(logged):
    for _ in range(52):
        assert add(logged, 1).status_code == 201
    with logged.app.state.database.transaction() as connection:
        assert connection.execute("SELECT COUNT(*) FROM operations").fetchone()[0] == 50


def test_future_database_version_not_overwritten(tmp_path):
    settings = Settings(tmp_path)
    connection = sqlite3.connect(settings.database)
    connection.execute("PRAGMA user_version=999")
    connection.close()
    with pytest.raises(RuntimeError):
        Database(settings).initialize()


def test_unknown_database_not_initialized_over_existing_data(tmp_path):
    settings = Settings(tmp_path)
    with sqlite3.connect(settings.database) as connection:
        connection.execute("CREATE TABLE other_project(value TEXT)")
        connection.execute("INSERT INTO other_project VALUES('keep')")
    with pytest.raises(RuntimeError):
        Database(settings).initialize()
    with sqlite3.connect(settings.database) as connection:
        assert connection.execute("SELECT value FROM other_project").fetchone()[0] == "keep"
        assert connection.execute("SELECT COUNT(*) FROM sqlite_master WHERE name='users'").fetchone()[0] == 0
