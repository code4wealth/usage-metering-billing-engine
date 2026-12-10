"""Exercise the integration suite's database selection without opening a connection."""

from unittest.mock import patch

import pytest
from alembic import command
from sqlalchemy.engine import make_url

from tests.database_target import alembic_config, resolve_test_database_url

APP_URL = "postgresql+psycopg://app:dummy%25pw@app.invalid/probe_dev?connect_timeout=2&dbname=probe_dev"
TEST_URL = "postgresql+psycopg://probe:other%40pw@test.invalid/probe_test?sslmode=require"
DERIVED_URL = "postgresql+psycopg://app:dummy%25pw@app.invalid/metering_test?connect_timeout=2"


@pytest.mark.parametrize(
    ("explicit", "expected"),
    [(TEST_URL, TEST_URL), (None, DERIVED_URL)],
    ids=["explicit-test-database", "derived-test-database"],
)
def test_alembic_connects_to_the_database_selected_by_pytest(
    explicit: str | None, expected: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", APP_URL)
    if explicit is None:
        monkeypatch.delenv("TEST_DATABASE_URL", raising=False)
    else:
        monkeypatch.setenv("TEST_DATABASE_URL", explicit)

    target = resolve_test_database_url()
    assert target is not None
    assert make_url(target) == make_url(expected)

    class StopBeforeConnect(Exception):
        pass

    with patch(
        "sqlalchemy.ext.asyncio.async_engine_from_config", side_effect=StopBeforeConnect
    ) as factory:
        with pytest.raises(StopBeforeConnect):
            command.current(alembic_config(target))

    assert make_url(factory.call_args.args[0]["sqlalchemy.url"]) == make_url(expected)
