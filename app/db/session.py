"""Session factory, the per-request dependency, and the readiness ping.

Source: docs/ENGINEERING_SPEC.md section 11 - one AsyncSession per request via
a dependency; never shared across tasks (invariant I10).

`expire_on_commit=False` keeps returned ORM objects readable after the request
transaction commits, which is what a JSON response serialiser needs.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

logger = logging.getLogger("app.db.session")


def build_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


async def get_session(request: Any) -> AsyncIterator[AsyncSession]:
    """FastAPI dependency. The factory lives on app.state (set in the lifespan).

    Typed loosely on purpose: the real signature is bound with
    `functools.partial` in app.main so the dependency carries no global state.
    """
    factory = request.app.state.session_factory
    async with factory() as session:
        yield session


async def ping(engine: AsyncEngine) -> bool:
    """True when the database answers `SELECT 1`. Used by GET /health/ready.

    On failure the exception *type name* is logged and nothing else: driver
    messages can embed the DSN (invariant I11), and the type alone already tells
    "database is down" (OperationalError) apart from "wrong event loop on
    Windows" (InterfaceError, decision D-18). Without it, both look like the
    same 503 `unreachable`.
    """
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001 - readiness must never raise into a 500
        logger.warning("readiness ping failed", extra={"error": type(exc).__name__})
        return False
    return True
