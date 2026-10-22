"""Start locally; optionally bind one explicitly selected private IPv4 for LAN preview."""
import argparse
import os
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def lan_address(value):
    from backend.config import is_lan_ipv4
    if not is_lan_ipv4(value):
        raise argparse.ArgumentTypeError("请填写电脑网卡的私有 IPv4（10.x、172.16–31.x 或 192.168.x），不能用 0.0.0.0 或公网地址")
    return value


def main():
    parser = argparse.ArgumentParser(description="启动本地服务器版；默认仅本机，可显式开启局域网试用")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--base-path", default="", help="可选路径前缀，例如 /swim-kick-tracker；默认使用根路径")
    parser.add_argument("--lan-ip", type=lan_address, help="电脑热点/Wi-Fi 网卡的私有 IPv4，仅临时试用")
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("端口必须在 1024 到 65535 之间")
    os.environ["SWIM_DATA_DIR"] = str(ROOT / "data")
    host = args.lan_ip or "127.0.0.1"
    os.environ["SWIM_PUBLIC_URL"] = f"http://{host}:{args.port}"
    os.environ["SWIM_BASE_PATH"] = args.base_path
    # A leftover environment setting cannot silently open the default launcher to LAN.
    os.environ["SWIM_ALLOW_LAN_HTTP"] = "1" if args.lan_ip else "0"
    from backend.config import Settings
    from backend.database import Database
    from backend.main import create_app
    from backend.manage import set_owner
    import uvicorn

    try:
        settings = Settings.from_env()
    except ValueError as error:
        parser.error(str(error))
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
    print("局域网试用地址：" if args.lan_ip else "本机访问地址：", settings.public_url + settings.base_path + "/", flush=True)
    if args.lan_ip:
        print("仅在自己的热点或可信局域网临时试用 HTTP；使用现有账号和真实记录。Ctrl+C 停止。", flush=True)
    print(f"当前数据库有 {record_count} 条记录。旧版 JSON 可在数据页核对预览后导入。", flush=True)
    uvicorn.run(create_app(settings), host=host, port=args.port)


if __name__ == "__main__":
    main()
