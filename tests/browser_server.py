"""Disposable loopback server used by the browser tests; never uses project data/."""
import os
import sys
import threading

import uvicorn

from backend.config import Settings
from backend.database import Database
from backend.main import create_app
from backend.manage import set_owner


def main():
    if not os.environ.get("SWIM_BROWSER_TEST"):
        raise SystemExit("This helper is only for the automated browser tests")
    settings = Settings.from_env()
    database = Database(settings)
    database.initialize()
    with database.transaction() as connection:
        exists = connection.execute("SELECT id FROM users").fetchone()
    if not exists:
        set_owner(database, "test-owner", os.environ["SWIM_TEST_PASSWORD"])
    server = uvicorn.Server(uvicorn.Config(create_app(settings), host="127.0.0.1",
                                         port=int(os.environ["SWIM_TEST_PORT"]),
                                         access_log=False, log_level="warning"))

    def stop_on_input():
        sys.stdin.readline()
        server.should_exit = True

    threading.Thread(target=stop_on_input, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
