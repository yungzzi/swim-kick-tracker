import os
import re
from ipaddress import IPv4Address, IPv4Network
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
LAN_NETWORKS = tuple(IPv4Network(network) for network in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def is_lan_ipv4(value):
    try:
        address = IPv4Address(value)
    except ValueError:
        return False
    return any(address in network for network in LAN_NETWORKS)


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    public_url: str = "http://127.0.0.1:8000"
    session_days: int = 30
    allow_lan_http: bool = False
    base_path: str = ""

    def __post_init__(self):
        url = urlsplit(self.public_url)
        if (url.scheme not in ("http", "https") or not url.hostname or url.username
                or url.password or url.path or url.query or url.fragment):
            raise ValueError("SWIM_PUBLIC_URL 必须是完整的站点来源，不含路径或结尾斜杠")
        _ = url.port  # Validate malformed/out-of-range port numbers as early as startup.
        if url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1"):
            if not (self.allow_lan_http and is_lan_ipv4(url.hostname)):
                raise ValueError("HTTP 默认仅允许本机；局域网试用需显式启用并指定私有 IPv4，公网必须 HTTPS")
        if not 1 <= self.session_days <= 90:
            raise ValueError("SWIM_SESSION_DAYS 必须在 1 到 90 之间")
        if self.base_path and not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)+", self.base_path):
            raise ValueError("SWIM_BASE_PATH 应为空或 /swim-kick-tracker 这样的路径，不含末尾斜杠")

    @property
    def database(self):
        return self.data_dir / "swim.sqlite3"

    @property
    def secure(self):
        return self.public_url.startswith("https://")

    @property
    def cookie_name(self):
        return "__Host-swim_session" if self.secure else "swim_session"

    @classmethod
    def from_env(cls):
        return cls(
            Path(os.environ.get("SWIM_DATA_DIR", ROOT / "data")).resolve(),
            os.environ.get("SWIM_PUBLIC_URL", "http://127.0.0.1:8000"),
            int(os.environ.get("SWIM_SESSION_DAYS", "30")),
            os.environ.get("SWIM_ALLOW_LAN_HTTP", "0") == "1",
            os.environ.get("SWIM_BASE_PATH", ""),
        )
