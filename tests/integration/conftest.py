"""Fixtures for the tests that need the owner's real PostgreSQL (decision Q18-a).

These tests are never faked. When the database is not reachable they SKIP with
the reason, because a skip is honest and a pass would not be.

Two environment variables drive them:

* ``TEST_DATABASE_URL`` - used as-is when set (preferred);
* otherwise ``DATABASE_URL`` with its database name replaced by ``metering_test``,
  so an integration run can never touch development data in ``metering``.

Neither value is ever printed in full: SQLAlchemy renders it with the password
hidden.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from sqlalchemy.engine import make_url

ROOT = Path(__file__).resolve().parents[2]
TEST_DATABASE_NAME = "metering_test"


def masked(url: str) -> str:
    return make_url(url).render_as_string(hide_password=True)


def resolve_test_database_url() -> str | None:
    explicit = os.environ.get("TEST_DATABASE_URL")
    if explicit:
        return explicit
    base = os.environ.get("DATABASE_URL")
    if not base:
        return None
    return f"{base.rsplit('/', 1)[0]}/{TEST_DATABASE_NAME}"


def alembic_config(database_url: str) -> Config:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    return cfg


@pytest.fixture(scope="session")
def database_url() -> str:
    url = resolve_test_database_url()
    if url is None:
        pytest.skip("set TEST_DATABASE_URL (or DATABASE_URL) to run the integration tests")
    return url


@pytest.fixture(scope="session")
def safe_url(database_url: str) -> str:
    """The database URL with the password hidden, for use in messages (I11)."""
    return masked(database_url)


@pytest.fixture(scope="session")
def alembic_cfg(database_url: str) -> Config:
    return alembic_config(database_url)


@pytest.fixture(scope="session")
def sync_engine(database_url: str) -> Iterator[sa.Engine]:
    """A synchronous engine.

    Synchronous on purpose: alembic's env.py calls asyncio.run(), which cannot be
    nested inside pytest-asyncio's loop, and `postgresql+psycopg://` gives the
    psycopg-3 driver in both sync and async form.
    """
    engine = sa.create_engine(database_url, poolclass=sa.pool.NullPool)
    try:
        with engine.connect():
            pass
    except Exception as exc:  # noqa: BLE001 - reported as a skip, with the reason
        engine.dispose()
        pytest.skip(f"cannot reach {masked(database_url)}: {type(exc).__name__}: {exc}")
    yield engine
    engine.dispose()


