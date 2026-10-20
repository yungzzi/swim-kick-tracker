"""Start the server edition locally. Binds loopback only and never imports legacy records."""
import argparse
import os
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def main():
    parser = argparse.ArgumentParser(description="启动本地服务器版，仅本机可访问")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("端口必须在 1024 到 65535 之间")
    os.environ["SWIM_DATA_DIR"] = str(ROOT / "data")
    os.environ["SWIM_PUBLIC_URL"] = f"http://127.0.0.1:{args.port}"
    from backend.config import Settings
    from backend.database import Database
    from backend.main import create_app
    from backend.manage import set_owner
    import uvicorn

    settings = Settings.from_env()
    database = Database(settings)
    database.initialize()
    with database.transaction() as connection:
        exists = connection.execute("SELECT id FROM users").fetchone()
        record_count = connection.execute("SELECT COUNT(*) FROM records").fetchone()[0]
    if not exists:
        password = secrets.token_urlsafe(18)
        set_owner(database, "owner", password)
        credentials = settings.data_dir / "local-login.txt"
        descriptor = os.open(credentials, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(f"仅供本机开发使用，不要上传此文件。\n账号：owner\n密码：{password}\n")
        print("首次本地账号已创建，登录信息见：", credentials, flush=True)
    print("本机访问地址：", settings.public_url, flush=True)
    print(f"当前数据库有 {record_count} 条记录。旧版 JSON 可在数据页核对预览后导入。", flush=True)
    uvicorn.run(create_app(settings), host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
