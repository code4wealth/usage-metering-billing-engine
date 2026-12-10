"""Fixtures for the tests that need the owner's real PostgreSQL (decision Q18-a).

These tests are never faked. When the database is not reachable they SKIP with
the reason, because a skip is honest and a pass would not be.

The database is resolved in this order:

1. ``TEST_DATABASE_URL`` - an explicitly designated disposable database (preferred);
2. ``DATABASE_URL`` from the environment;
3. ``DATABASE_URL`` from the project ``.env`` (through ``Settings``).

In cases 2 and 3 the database *name* is replaced by ``metering_test``, so an
integration run can never touch development data in ``metering``. That third
step exists because the owner's first run skipped all 8 tests: pytest does not
read ``.env``, only the app does.

Both engines use the resolved URL. The fixture checks the connected database
before the first migration and never includes a DSN in diagnostics.
"""

from __future__ import annotations

from collections.abc import Iterator
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from sqlalchemy.engine import make_url

from app.main import create_app
from scripts.seed_plans import seed
from tests.database_target import alembic_config, resolve_test_database_url


@pytest.fixture(scope="session")
def database_url() -> str:
    url = resolve_test_database_url()
    if url is None:
        pytest.skip("set TEST_DATABASE_URL (or DATABASE_URL) to run the integration tests")
    return url


@pytest.fixture(scope="session")
def alembic_cfg(database_url: str) -> Config:
    return alembic_config(database_url)


@pytest.fixture(scope="session")
def sync_engine(database_url: str) -> Iterator[sa.Engine]:
    """Verify the target before the suite is allowed to reset its schema."""
    target = make_url(database_url)
    expected = target.database or target.query.get("dbname")
    if not expected or expected == "metering":
        pytest.fail("Migration tests require a named disposable database other than metering.", pytrace=False)
    engine = sa.create_engine(target, poolclass=sa.pool.NullPool)
    try:
        try:
            with engine.connect() as connection:
                actual = connection.scalar(sa.text("SELECT current_database()"))
        except sa.exc.OperationalError as exc:
            pytest.skip(f"cannot reach the test database: {type(exc).__name__}")
        if actual != expected:
            pytest.fail("PostgreSQL selected a different database from the requested test target.", pytrace=False)
        yield engine
    finally:
        engine.dispose()


@pytest.fixture(scope="module")
def migrated(alembic_cfg: Config, sync_engine: sa.Engine) -> Iterator[None]:
    """Give each live test module the migrated schema on the verified target."""
    existing = set(sa.inspect(sync_engine).get_table_names())
    if existing - {"alembic_version"}:
        pytest.fail("Test database is not empty; use a fresh disposable database.", pytrace=False)
    command.upgrade(alembic_cfg, "head")
    try:
        yield
    finally:
        # Only tables created by this fixture can be present. Revision 0002
        # intentionally refuses a lossy downgrade of real receipts/statements.
        if sa.inspect(sync_engine).has_table("tenants"):
            with sync_engine.begin() as conn:
                conn.execute(sa.text("TRUNCATE tenants CASCADE"))
        command.downgrade(alembic_cfg, "base")


@pytest.fixture
async def live_app(migrated, database_url, make_settings):
    settings = make_settings(database_url=database_url)
    await seed(settings)
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        yield app


@pytest.fixture
async def tenant_client(live_app):
    async with AsyncClient(transport=ASGITransport(app=live_app), base_url="http://testserver") as client:
        yield client


@pytest.fixture
async def account(tenant_client):
    response = await tenant_client.post("/tenants", json={"name": "Test", "email": f"{uuid4()}@example.com"})
    assert response.status_code == 201
    return response.json()
