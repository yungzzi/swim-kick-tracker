"""Local administration: python -m backend.manage --help."""
import argparse
import getpass
import os
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from .auth import PASSWORDS
from .config import Settings
from .database import Database
from .service import distance


def set_owner(database, username, password, reset=False):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", username):
        raise ValueError("账号只允许 1–64 位英文字母、数字、下划线或连字符")
    if not 12 <= len(password) <= 1024:
        raise ValueError("密码长度必须在 12 到 1024 位之间")
    encoded = PASSWORDS.hash(password)
    with database.transaction(write=True) as connection:
        exists = connection.execute("SELECT id FROM users").fetchone()
        if exists and not reset:
            raise ValueError("账号已经存在；如需重置，请使用 reset-password")
        connection.execute("INSERT INTO users VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET "
                           "username=excluded.username,password_hash=excluded.password_hash", (username, encoded))
        connection.execute("DELETE FROM sessions")


def restore_to(source, target):
    """Restore to a NEW file; deliberately cannot overwrite a running production database."""
    source, target = Path(source).resolve(), Path(target).resolve()
    if target.exists():
        raise ValueError("恢复目标必须是不存在的新文件；请先停止服务并另行保存现有数据库")
    if not source.is_file():
        raise ValueError("备份文件不存在")
    connection = sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)
    try:
        if connection.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("备份数据库损坏")
        if connection.execute("PRAGMA user_version").fetchone()[0] != 1:
            raise ValueError("备份结构版本不受支持")
        for table in ("users", "records", "metadata", "operations", "sessions", "mutations", "login_attempts"):
            connection.execute(f"SELECT * FROM {table} LIMIT 0")
        target.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(descriptor)
        try:
            destination = sqlite3.connect(target)
            try:
                connection.backup(destination)
                destination.execute("DELETE FROM sessions")
                destination.commit()
            finally:
                destination.close()
        except Exception:
            target.unlink(missing_ok=True)
            raise
    finally:
        connection.close()
    return target


def main():
    parser = argparse.ArgumentParser(description="Swim Kick Tracker 管理命令")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("create-user", "reset-password"):
        commands.add_parser(name).add_argument("username")
    commands.add_parser("backup").add_argument("--keep", type=int, default=30,
                                               help="保留最近 N 份定时/手动备份（至少 1）")
    commands.add_parser("check").add_argument("--database", type=Path,
                                             help="只读检查指定数据库，例如恢复演练生成的新文件")
    restore = commands.add_parser("restore")
    restore.add_argument("source")
    restore.add_argument("target")
    args = parser.parse_args()
    try:
        if args.command == "restore":
            print("已恢复到新数据库，并撤销所有登录会话：", restore_to(args.source, args.target))
            return
        database = Database(Settings.from_env())
        if args.command == "check":
            target = (args.database or database.settings.database).resolve()
            if not target.is_file():
                raise ValueError("待检查数据库不存在；未创建新数据库")
            with closing(sqlite3.connect(target.as_uri() + "?mode=ro", uri=True)) as connection:
                print("integrity:", connection.execute("PRAGMA integrity_check").fetchone()[0])
                count, total, latest = connection.execute(
                    "SELECT COUNT(*),COALESCE(SUM(distance_cm),0),MAX(datetime) FROM records").fetchone()
                print("records:", count)
                print("total_distance:", distance(total))
                print("last_record:", latest)
                print("revision:", connection.execute("SELECT revision FROM metadata").fetchone()[0])
            return
        if args.command != "create-user" and not database.settings.database.is_file():
            raise ValueError("数据库不存在；请核对 SWIM_DATA_DIR，未创建新数据库")
        database.initialize()
        if args.command in ("create-user", "reset-password"):
            password = getpass.getpass("设置密码（至少 12 位，不回显）：")
            if password != getpass.getpass("再次输入密码："):
                raise ValueError("两次密码不一致")
            set_owner(database, args.username, password, reset=args.command == "reset-password")
            print("账号已保存；旧登录会话已失效。")
        elif args.command == "backup":
            if args.keep < 1:
                raise ValueError("备份保留数至少为 1")
            print("备份完成：", database.backup())
            backups = sorted((database.settings.data_dir / "backups").glob("backup-*.sqlite3"),
                             key=lambda item: item.name, reverse=True)
            for old in backups[args.keep:]:
                old.unlink()
    except (ValueError, sqlite3.Error) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
