"""Revision 0001 against a real PostgreSQL 16 (owner-run; decision Q18-a).

Covers the Phase 3 exit criteria that offline checks cannot:

* ``alembic upgrade head`` creates the ten documented tables in PostgreSQL;
* the live schema matches the ORM models (no autogenerate drift);
* the constraints actually reject bad data at the database level;
* ``alembic downgrade base`` removes everything it created.

PowerShell, from the project root with .venv active and the metering-db
container healthy:

    docker exec -it metering-db psql -U metering -d postgres -c "CREATE DATABASE metering_test;"
    $env:TEST_DATABASE_URL = "postgresql+psycopg://metering:change_me_locally@localhost:5432/metering_test"
    pytest tests/integration -q
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext

from app.db.base import Base
from app.models import ALL_MODELS  # noqa: F401 - registers every table

pytestmark = pytest.mark.integration

EXPECTED_TABLES = sorted(Base.metadata.tables)


@pytest.fixture(scope="module")
def migrated(alembic_cfg: Config, safe_url: str, sync_engine: sa.Engine) -> None:
    """Upgrade to head once for the module; leave the database empty afterwards."""
    cfg = alembic_cfg
    inspector = sa.inspect(sync_engine)
    existing = set(inspector.get_table_names())
    ours = set(EXPECTED_TABLES) | {"alembic_version"}
    if existing - ours:
        pytest.skip(
            f"{safe_url} already holds unrelated tables "
            f"{sorted(existing - ours)}; point TEST_DATABASE_URL at an empty database"
        )
    if existing:
        # A previous run stopped before its teardown; reset instead of failing.
        command.downgrade(cfg, "base")

    command.upgrade(cfg, "head")
    try:
        yield
    finally:
        with sync_engine.connect() as connection:
            stamped = connection.execute(
                sa.text("SELECT to_regclass('public.alembic_version')")
            ).scalar()
        if stamped:
            command.downgrade(cfg, "base")


def _stamped_revision(sync_engine: sa.Engine) -> str | None:
    with sync_engine.connect() as connection:
        return connection.execute(sa.text("SELECT version_num FROM alembic_version")).scalar()


def test_upgrade_head_creates_every_documented_table(migrated: None, sync_engine: sa.Engine) -> None:
    tables = set(sa.inspect(sync_engine).get_table_names())
    assert set(EXPECTED_TABLES) <= tables, sorted(set(EXPECTED_TABLES) - tables)
    assert len(EXPECTED_TABLES) == 10
    assert len(ALL_MODELS) == 10


def test_upgrade_head_stamps_revision_0001(migrated: None, sync_engine: sa.Engine) -> None:
    assert _stamped_revision(sync_engine) == "0001_initial_schema"


def test_live_schema_matches_the_models(migrated: None, sync_engine: sa.Engine) -> None:
    """No autogenerate drift: what the migration built is what the ORM maps."""
    with sync_engine.connect() as connection:
        context = MigrationContext.configure(
            connection, opts={"compare_type": True, "compare_server_default": True}
        )
        differences = compare_metadata(context, Base.metadata)
    assert differences == [], f"schema drift: {differences}"


def test_expected_indexes_reach_postgres(migrated: None, sync_engine: sa.Engine) -> None:
    inspector = sa.inspect(sync_engine)
    index_names = {
        index["name"] for table in EXPECTED_TABLES for index in inspector.get_indexes(table)
    }
    for required in (
        "ix_usage_records_tenant_requested_asc",
        "ix_usage_records_tenant_requested_desc",
        "uq_subscriptions_one_live_per_tenant",
        "ix_api_keys_tenant_id",
        "ix_payments_invoice_id",
    ):
        assert required in index_names, required


def test_one_live_subscription_per_tenant_is_enforced(
    migrated: None, sync_engine: sa.Engine
) -> None:
    """docs/DATABASE.md partial unique index: only 'canceled' may repeat."""
    tenant_id = uuid.uuid4()
    period_start = datetime(2026, 12, 1, tzinfo=UTC)
    period_end = datetime(2027, 1, 1, tzinfo=UTC)
    insert = sa.text(
        """
        INSERT INTO subscriptions
            (id, tenant_id, plan_id, status, stripe_subscription_id,
             current_period_start, current_period_end)
        VALUES
            (:id, :tenant_id, 1, :status, :stripe_id, :start, :end)
        """
    )

    with sync_engine.begin() as connection:
        connection.execute(
            sa.text(
                "INSERT INTO tenants (id, name, email, created_at) "
                "VALUES (:id, 'Integration Tenant', :email, :created_at)"
            ),
            {"id": tenant_id, "email": f"int-{tenant_id}@example.test", "created_at": period_start},
        )
        connection.execute(
            insert,
            {
                "id": uuid.uuid4(),
                "tenant_id": tenant_id,
                "status": "active",
                "stripe_id": f"sub_{tenant_id}",
                "start": period_start,
                "end": period_end,
            },
        )

    # A second live subscription for the same tenant must be rejected...
    with pytest.raises(sa.exc.IntegrityError):
        with sync_engine.begin() as connection:
            connection.execute(
                insert,
                {
                    "id": uuid.uuid4(),
                    "tenant_id": tenant_id,
                    "status": "past_due",
                    "stripe_id": f"sub_second_{tenant_id}",
                    "start": period_start,
                    "end": period_end,
                },
            )

    # ...but a canceled one is allowed, which is what makes the index partial.
    with sync_engine.begin() as connection:
        connection.execute(
            insert,
            {
                "id": uuid.uuid4(),
                "tenant_id": tenant_id,
                "status": "canceled",
                "stripe_id": f"sub_canceled_{tenant_id}",
                "start": period_start,
                "end": period_end,
            },
        )


def test_check_constraints_reject_bad_rows(migrated: None, sync_engine: sa.Engine) -> None:
    """Every CHECK from docs/DATABASE.md is enforced by PostgreSQL, not by Python."""
    with sync_engine.begin() as connection:
        connection.execute(
            sa.text(
                "INSERT INTO plans (id, code, monthly_call_limit, monthly_token_limit, "
                "base_price_micro_usd, input_rate_micro_per_million, "
                "output_rate_micro_per_million, stripe_price_id) "
                "VALUES (99, 'check_probe', 10, 100, 0, 0, 0, 'price_probe')"
            )
        )

    def expect_reject(sql: str, params: dict) -> None:
        with pytest.raises(sa.exc.IntegrityError):
            with sync_engine.begin() as connection:
                connection.execute(sa.text(sql), params)

    expect_reject(
        "INSERT INTO plans (id, code, monthly_call_limit, monthly_token_limit, "
        "base_price_micro_usd, input_rate_micro_per_million, "
        "output_rate_micro_per_million, stripe_price_id) "
        "VALUES (98, 'negative_limit', -1, 100, 0, 0, 0, 'price_x')",
        {},
    )

    tenant_id = uuid.uuid4()
    with sync_engine.begin() as connection:
        connection.execute(
            sa.text(
                "INSERT INTO tenants (id, name, email, created_at) "
                "VALUES (:id, 'Check Tenant', :email, now())"
            ),
            {"id": tenant_id, "email": f"check-{tenant_id}@example.test"},
        )
        # total_tokens must equal input + output
        connection.execute(
            sa.text(
                "INSERT INTO usage_counters (tenant_id, period_start, api_calls_used, tokens_used) "
                "VALUES (:tenant_id, :period_start, 0, 0)"
            ),
            {"tenant_id": tenant_id, "period_start": date(2026, 12, 1)},
        )

    expect_reject(
        "UPDATE usage_counters SET tokens_used = -1 "
        "WHERE tenant_id = :tenant_id",
        {"tenant_id": tenant_id},
    )
    expect_reject(
        "INSERT INTO invoices (id, tenant_id, subscription_id, period_start, period_end, "
        "usage_cost_micro_usd, base_fee_micro_usd, total_micro_usd, status) "
        "VALUES (:id, :tenant_id, NULL, :start, :end, 100, 100, 999, 'draft')",
        {
            "id": uuid.uuid4(),
            "tenant_id": tenant_id,
            "start": date(2026, 12, 1),
            "end": date(2026, 12, 31),
        },
    )
    expect_reject(
        "INSERT INTO webhook_events (id, provider, event_id, event_type, payload, status, "
        "received_at, processed_at) "
        "VALUES (:id, 'stripe', :event_id, 'invoice.paid', '{}', 'nonsense', now(), now())",
        {"id": uuid.uuid4(), "event_id": f"evt_{uuid.uuid4()}"},
    )


def test_duplicate_provider_event_id_is_rejected(migrated: None, sync_engine: sa.Engine) -> None:
    """Webhook replay protection: unique (provider, event_id)."""
    insert = sa.text(
        "INSERT INTO webhook_events (id, provider, event_id, event_type, payload, status, "
        "received_at, processed_at) VALUES (:id, 'stripe', :event_id, 'invoice.paid', '{}', "
        "'received', now(), now())"
    )
    event_id = f"evt_{uuid.uuid4()}"
    with sync_engine.begin() as connection:
        connection.execute(insert, {"id": uuid.uuid4(), "event_id": event_id})
    with pytest.raises(sa.exc.IntegrityError):
        with sync_engine.begin() as connection:
            connection.execute(insert, {"id": uuid.uuid4(), "event_id": event_id})


def test_downgrade_base_drops_everything_it_created(
    migrated: None, alembic_cfg: Config, sync_engine: sa.Engine
) -> None:
    cfg = alembic_cfg
    assert _stamped_revision(sync_engine) == "0001_initial_schema"

    command.downgrade(cfg, "base")

    tables = set(sa.inspect(sync_engine).get_table_names())
    assert tables.isdisjoint(EXPECTED_TABLES), sorted(tables & set(EXPECTED_TABLES))
    assert "alembic_version" not in tables or _stamped_revision(sync_engine) is None
