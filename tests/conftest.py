"""Shared fixtures.

Every Settings instance here is built with `_env_file=None` so tests are
hermetic: they must pass identically on a machine that has a real `.env` and on
one that does not (invariant I11 - tests never read the owner's secrets).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import Settings
from app.db.event_loop import LoopFactory
from app.main import create_app

# Dummy values only. The Stripe key is test-mode shaped because the app refuses
# anything else; none of these are real credentials.
TEST_VALUES: dict[str, Any] = {
    "app_env": "test",
    "log_level": "INFO",
    "database_url": "postgresql+psycopg://metering:test_dummy@localhost:5432/metering_test",
    "pro_price_micro_usd": 49_000_000,
    "input_rate_micro_per_million": 2_500_000,
    "output_rate_micro_per_million": 10_000_000,
    "stripe_secret_key": "sk_test_unit_test_dummy",
    "stripe_webhook_secret": "whsec_unit_test_dummy",
    "stripe_pro_price_id": "price_unit_test_dummy",
    "rate_limit_per_minute": 120,
}


@pytest.fixture
def settings() -> Settings:
    return Settings(_env_file=None, **TEST_VALUES)


@pytest.fixture
def app(settings: Settings):
    return create_app(settings)


@pytest.fixture
async def client(app) -> AsyncIterator[AsyncClient]:
    """ASGITransport does NOT run the lifespan, so app.state.engine stays unset.

    That is what makes the '/health/ready -> 503 not_configured' branch testable
    without a database. The lifespan-driven paths are covered in
    tests/integration/.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as c:
        yield c


@pytest.fixture
def test_values() -> dict[str, Any]:
    """A copy of the dummy configuration, for tests that need to mutate it."""
    return dict(TEST_VALUES)


@pytest.fixture
def make_settings(test_values):
    """Factory fixture: `make_settings(pro_price_micro_usd=-1)` etc."""

    def _make(**overrides) -> Settings:
        return Settings(_env_file=None, **{**test_values, **overrides})

    return _make


def pytest_asyncio_loop_factories() -> dict[str, LoopFactory]:
    """Run every async test on a Windows-safe loop (decision D-18).

    pytest-asyncio 1.5.0 builds its test loops with
    `asyncio.Runner(loop_factory=...)` and takes the factory from this hook;
    overriding its `event_loop_policy` fixture instead is deprecated by the
    plugin, and returning None here is a hard UsageError ("must return a
    non-empty mapping"), so the mapping is returned unconditionally.

    That costs nothing off Windows: `asyncio.SelectorEventLoop` *is* the default
    loop on Linux and macOS. On Windows it replaces the ProactorEventLoop, which
    cannot drive psycopg 3 - without this, any async database call inside a test
    dies with:

        InterfaceError: Psycopg cannot use the 'ProactorEventLoop' ...
    """
    return {"selector": asyncio.SelectorEventLoop}
