"""Select the database shared by the live test engine and the migration runner."""

from __future__ import annotations

import os
from pathlib import Path

from alembic.config import Config
from sqlalchemy.engine import make_url

from app.core.config import Settings

ROOT = Path(__file__).resolve().parents[1]
TEST_DATABASE_NAME = "metering_test"


def resolve_test_database_url() -> str | None:
    explicit = os.environ.get("TEST_DATABASE_URL")
    if explicit:
        return explicit

    base = os.environ.get("DATABASE_URL")
    if not base:
        # pytest does not load the app's .env. Without usable settings, the
        # integration fixture skips; the unit tests still run without Postgres.
        try:
            base = Settings().database_url
        except (ValueError, OSError):
            return None

    # libpq's dbname query parameter takes precedence over the URL path. Remove
    # it when replacing the database, but preserve connection options such as SSL.
    target = make_url(base).difference_update_query(["dbname"]).set(database=TEST_DATABASE_NAME)
    return target.render_as_string(hide_password=False)


def alembic_config(database_url: str) -> Config:
    # Attributes bypass ConfigParser interpolation of percent-encoded credentials.
    return Config(str(ROOT / "alembic.ini"), attributes={"database_url": database_url})
