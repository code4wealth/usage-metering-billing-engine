"""Async engine construction (docs/ENGINEERING_SPEC.md sections 1 and 11).

`postgresql+psycopg://` is the async psycopg-3 URL (spec section 2). The engine
is created in the app lifespan and disposed on shutdown, never at import time,
so importing app.main only validates configuration.
"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.core.config import Settings

# ASSUMPTION: spec section 11 requires pool_size + max_overflow to exceed the
# concurrency N used in tests, but fixes no numbers. 5 + 10 = 15 slots.
DEFAULT_POOL_SIZE = 5
DEFAULT_MAX_OVERFLOW = 10


def build_engine(
    settings: Settings,
    *,
    pool_size: int = DEFAULT_POOL_SIZE,
    max_overflow: int = DEFAULT_MAX_OVERFLOW,
    echo: bool = False,
) -> AsyncEngine:
    """One engine per process; sessions are created from it per request (I10)."""
    return create_async_engine(
        settings.database_url,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_pre_ping=True,
        hide_parameters=True,
        echo=echo,
    )
