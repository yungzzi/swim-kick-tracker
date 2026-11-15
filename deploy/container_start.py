"""Start only against a deliberately initialized, writable SQLite database."""
import os
import sys
from urllib.parse import urlsplit

from backend.config import Settings


def main():
    settings = Settings.from_env()
    if sys.argv[1:] == ["health"]:
        from urllib.request import ProxyHandler, Request, build_opener

        request = Request(
            f"http://127.0.0.1:8000{settings.base_path}/api/health",
            headers={"Host": urlsplit(settings.public_url).netloc},
        )
        with build_opener(ProxyHandler({})).open(request, timeout=3) as response:
            return 0 if response.status == 200 else 1
    if os.geteuid() == 0:
        raise SystemExit("Refusing to run the web service as root")
    if not settings.database.is_file():
        raise SystemExit(f"Database missing: {settings.database}; check the mount or initialize explicitly")
    os.umask(0o077)
    os.execv(sys.executable, [
        sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "0.0.0.0",
        "--port", "8000", "--workers", "1", "--proxy-headers",
        "--forwarded-allow-ips", os.environ.get("SWIM_TRUSTED_PROXY", "127.0.0.1"),
    ])


if __name__ == "__main__":
    sys.exit(main())
