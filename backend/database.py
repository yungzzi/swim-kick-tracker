import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

SCHEMA_VERSION = 1
SCHEMA = """
CREATE TABLE users (
    id INTEGER PRIMARY KEY CHECK(id=1),
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
);
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    csrf_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE login_attempts (client TEXT NOT NULL, attempted_at INTEGER NOT NULL);
CREATE INDEX attempts_time ON login_attempts(attempted_at);
CREATE TABLE metadata (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
INSERT INTO metadata VALUES(1, 0);
CREATE TABLE records (
    id TEXT PRIMARY KEY,
    distance_cm INTEGER NOT NULL CHECK(ABS(distance_cm)<=100000000000),
    datetime TEXT NOT NULL,
    note TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('training','balance','adjustment')),
    CHECK(kind!='training' OR distance_cm>0)
);
CREATE INDEX records_datetime ON records(datetime);
CREATE TABLE operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    description TEXT NOT NULL,
    before_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE mutations (
    request_id TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    resulting_revision INTEGER NOT NULL
);
PRAGMA user_version=1;
"""


class Database:
    def __init__(self, settings):
        self.settings = settings

    def connect(self):
        connection = sqlite3.connect(self.settings.database, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=10000")
        return connection

    def initialize(self):
        self.settings.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        with self.transaction(write=True) as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                existing = connection.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchone()
                if existing:
                    raise RuntimeError("目标数据库已有未知表，已停止初始化，未覆盖现有数据")
                for statement in SCHEMA.split(";"):
                    if statement.strip():
                        connection.execute(statement)
            elif version != SCHEMA_VERSION:
                raise RuntimeError("数据库结构版本不受支持，请先核对程序与数据库版本")
        if os.name != "nt":
            self.settings.database.chmod(0o600)

    @contextmanager
    def transaction(self, write=False):
        connection = self.connect()
        try:
            connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def backup(self, prefix="backup"):
        directory = self.settings.data_dir / "backups"
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        destination = directory / f"{prefix}-{stamp}-{uuid4().hex[:8]}.sqlite3"
        try:
            source = self.connect()
            target = sqlite3.connect(destination)
            try:
                source.backup(target)
                result = target.execute("PRAGMA integrity_check").fetchone()[0]
                if result != "ok":
                    raise RuntimeError("备份完整性校验失败")
            finally:
                source.close()
                target.close()
            if os.name != "nt":
                destination.chmod(0o600)
            return destination
        except Exception:
            destination.unlink(missing_ok=True)
            raise


def read_records(connection):
    return [dict(row) for row in connection.execute("SELECT * FROM records ORDER BY datetime,id")]


def write_records(connection, records):
    connection.execute("DELETE FROM records")
    connection.executemany(
        "INSERT INTO records(id,distance_cm,datetime,note,kind) VALUES(?,?,?,?,?)",
        [(r["id"], r["distance_cm"], r["datetime"], r["note"], r["kind"]) for r in records],
    )


def add_operation(connection, description, before):
    connection.execute(
        "INSERT INTO operations(description,before_json,created_at) VALUES(?,?,?)",
        (description, json.dumps(before, ensure_ascii=False), datetime.now(timezone.utc).isoformat()),
    )
    connection.execute("DELETE FROM operations WHERE id NOT IN "
                       "(SELECT id FROM operations ORDER BY id DESC LIMIT 50)")
