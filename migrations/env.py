"""Alembic environment - async, metadata-driven, no credentials in any file.

Source: docs/ENGINEERING_SPEC.md section 1 ("Alembic (sync runner using the
same driver)"), decision Q19 (URL from the environment, never in alembic.ini),
invariant I11 (secrets only via env vars).

Programmatic callers can pass their database URL in Config.attributes. Without
that override the CLI uses DATABASE_URL, falling back to Settings().database_url.

The async migrations run through app.db.event_loop.run_async, never a bare
asyncio.run: on Windows the default ProactorEventLoop cannot drive psycopg 3
(decision D-18).
"""

from __future__ import annotations

import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.core.config import Settings
from app.db.base import Base
from app.db.event_loop import run_async
from app.models import ALL_MODELS  # noqa: F401 - importing registers every table

config = context.config

# When pytest or another application calls Alembic, it owns the process's
# loggers. fileConfig would replace its handlers and disable existing loggers.
if config.cmd_opts is not None and config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def _database_url() -> str:
    if "database_url" in config.attributes:
        return config.attributes["database_url"]
    url = os.environ.get("DATABASE_URL")
    if url:
        return url
    return Settings().database_url


def _compare_kwargs() -> dict[str, bool]:
    # compare_type: catch VARCHAR(10) -> TEXT drift.
    # compare_server_default: catch a default added in the model but not migrated.
    return {"compare_type": True, "compare_server_default": True}


def run_migrations_offline() -> None:
    """Emit SQL to stdout without a DBAPI connection (`alembic ... --sql`)."""
    context.configure(
        url=_database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        **_compare_kwargs(),
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata, **_compare_kwargs())
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    configuration = config.get_section(config.config_ini_section, {})
    configuration["sqlalchemy.url"] = _database_url()
    connectable = async_engine_from_config(
        configuration, prefix="sqlalchemy.", poolclass=pool.NullPool
    )
    try:
        async with connectable.connect() as connection:
            await connection.run_sync(do_run_migrations)
    finally:
        await connectable.dispose()


def run_migrations_online() -> None:
    run_async(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
