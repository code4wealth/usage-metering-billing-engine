"""Fixtures for the tests that need the owner's real PostgreSQL (decision Q18-a).

These tests are never faked. When the database is not reachable they SKIP with
the reason, because a skip is honest and a pass would not be.

The database is resolved in this order:

1. ``TEST_DATABASE_URL`` - used as-is when set (preferred);
2. ``DATABASE_URL`` from the environment;
3. ``DATABASE_URL`` from the project ``.env`` (through ``Settings``).

In cases 2 and 3 the database *name* is replaced by ``metering_test``, so an
integration run can never touch development data in ``metering``. That third
step exists because the owner's first run skipped all 8 tests: pytest does not
read ``.env``, only the app does.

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
        # Fall back to the same .env the app reads, so `pytest tests/integration`
        # needs no extra environment setup. A missing or invalid .env must skip,
        # not fail: the unit suite has to stay green on a machine without one.
        try:
            from app.core.config import Settings

            base = Settings().database_url
        except Exception:  # noqa: BLE001 - reported as a skip, never as a crash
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


