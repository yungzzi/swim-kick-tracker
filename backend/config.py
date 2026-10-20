import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    public_url: str = "http://127.0.0.1:8000"
    session_days: int = 30

    def __post_init__(self):
        url = urlsplit(self.public_url)
        if (url.scheme not in ("http", "https") or not url.hostname or url.username
                or url.password or url.path or url.query or url.fragment):
            raise ValueError("SWIM_PUBLIC_URL 必须是完整的站点来源，不含路径或结尾斜杠")
        _ = url.port  # Validate malformed/out-of-range port numbers as early as startup.
        if url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1"):
            raise ValueError("HTTP 仅允许本机开发；公网访问必须配置 HTTPS")
        if not 1 <= self.session_days <= 90:
            raise ValueError("SWIM_SESSION_DAYS 必须在 1 到 90 之间")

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
        )
