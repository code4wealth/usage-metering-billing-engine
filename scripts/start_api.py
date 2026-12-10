"""Compose entry point: validate, migrate and seed before accepting requests."""

import os
import sys

from alembic import command
from alembic.config import Config
from sqlalchemy.engine import URL

from app.core.config import Settings
from app.db.event_loop import run_async
from scripts.seed_plans import seed


def main() -> None:
    # Compose connects by service name. URL.create also handles passwords with
    # URL-reserved characters, independently of the host developer's DATABASE_URL.
    url = URL.create("postgresql+psycopg", username=os.environ["POSTGRES_USER"],
                     password=os.environ["POSTGRES_PASSWORD"], host="db", database=os.environ["POSTGRES_DB"])
    os.environ["DATABASE_URL"] = url.render_as_string(hide_password=False)
    settings = Settings()
    command.upgrade(Config("alembic.ini", attributes={"database_url": settings.database_url}), "head")
    run_async(seed(settings, preserve_existing=True))
    forwarded_allow_ips = os.environ.get("FORWARDED_ALLOW_IPS", "*")
    os.execl(
        sys.executable,
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "0.0.0.0",
        "--port",
        "8000",
        "--proxy-headers",
        "--forwarded-allow-ips",
        forwarded_allow_ips,
    )


if __name__ == "__main__":
    main()
