"""Schema-level checks that run without a database.

Everything asserted here comes from docs/DATABASE.md, the ER diagram in
docs/diagrams/src/11_er_diagram.dot, or an invariant in CLAUDE.md section 5.
"""

from __future__ import annotations

import re
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID

from app.db.base import Base
from app.models import ALL_MODELS

#: docs/diagrams/src/11_er_diagram.dot is the authoritative column list.
ER_DIAGRAM = Path(__file__).resolve().parents[2] / "docs/diagrams/src/11_er_diagram.dot"


def er_columns() -> dict[str, dict[str, str]]:
    """table name -> {column name: "TYPE [PK|UK|FK|null...]"} as drawn in the DOT."""
    text = ER_DIAGRAM.read_text(encoding="utf-8")
    parsed: dict[str, dict[str, str]] = {}
    for statement in text.splitlines():
        node = re.match(r"(\w+) \[label=", statement)
        if not node:
            continue
        cells = re.findall(r'PORT="(\w+)">([^<]*)</TD>', statement)
        parsed[node.group(1)] = {name: label.strip() for name, label in cells}
    return parsed

EXPECTED_TABLES = {
    "tenants",
    "api_keys",
    "plans",
    "subscriptions",
    "usage_counters",
    "usage_records",
    "idempotency_records",
    "invoices",
    "provider_invoices",
    "payments",
    "webhook_events",
}

MONEY_COLUMNS = {
    "plans.base_price_micro_usd",
    "plans.input_rate_micro_per_million",
    "plans.output_rate_micro_per_million",
    "usage_records.cost_micro_usd",
    "invoices.usage_cost_micro_usd",
    "invoices.base_fee_micro_usd",
    "invoices.total_micro_usd",
    "payments.amount_micro_usd",
    "provider_invoices.amount_due_micro_usd",
    "provider_invoices.amount_paid_micro_usd",
}


def test_exactly_the_documented_tables_are_mapped() -> None:
    assert len(ALL_MODELS) == 11
    assert set(Base.metadata.tables) == EXPECTED_TABLES


def test_every_money_column_is_bigint_and_none_is_float() -> None:
    """Invariant I1: integer micro-dollars; no float/Decimal in money paths."""
    for table in Base.metadata.tables.values():
        for column in table.columns:
            assert not isinstance(column.type, (sa.Float, sa.Numeric)), (
                f"{table.name}.{column.name} must not be a floating-point type"
            )
    for qualified in MONEY_COLUMNS:
        table_name, column_name = qualified.split(".")
        column = Base.metadata.tables[table_name].columns[column_name]
        assert isinstance(column.type, sa.BigInteger), qualified


def test_every_timestamp_is_timestamptz() -> None:
    """docs/DATABASE.md: all timestamps TIMESTAMPTZ stored in UTC."""
    drawn = {
        f"{table}.{column}"
        for table, columns in er_columns().items()
        for column, label in columns.items()
        if "TIMESTAMPTZ" in label
    }
    mapped = {
        f"{table.name}.{column.name}"
        for table in Base.metadata.tables.values()
        for column in table.columns
        if isinstance(column.type, sa.DateTime)
    }
    for column in mapped:
        table_name, column_name = column.split(".")
        assert Base.metadata.tables[table_name].columns[column_name].type.timezone is True, column
    assert mapped == drawn, f"only-in-models={sorted(mapped - drawn)} only-in-diagram={sorted(drawn - mapped)}"


def test_columns_match_the_er_diagram_exactly() -> None:
    """Guard against inventing or dropping a column relative to the docs."""
    for table_name, drawn in sorted(er_columns().items()):
        assert table_name in Base.metadata.tables, table_name
        mapped = set(Base.metadata.tables[table_name].columns.keys())
        assert mapped == set(drawn), (
            f"{table_name}: only-in-models={sorted(mapped - set(drawn))} "
            f"only-in-diagram={sorted(set(drawn) - mapped)}"
        )


def test_uuid_primary_keys_and_jsonb_payloads() -> None:
    for name in EXPECTED_TABLES - {"plans", "usage_counters"}:
        table = Base.metadata.tables[name]
        pk = list(table.primary_key.columns)
        assert len(pk) == 1 and isinstance(pk[0].type, PG_UUID), name
    assert isinstance(Base.metadata.tables["webhook_events"].c.payload.type, JSONB)
    assert isinstance(Base.metadata.tables["idempotency_records"].c.response_body.type, JSONB)


def test_composite_and_smallint_primary_keys() -> None:
    counters = Base.metadata.tables["usage_counters"]
    assert [c.name for c in counters.primary_key.columns] == ["tenant_id", "period_start"]
    plans_id = Base.metadata.tables["plans"].c.id
    assert isinstance(plans_id.type, sa.SmallInteger)
    assert plans_id.primary_key and plans_id.autoincrement is True


def test_no_orm_relationships_yet() -> None:
    """I10: a lazy-loaded relationship under asyncio raises MissingGreenlet.
    Phase 3 declares foreign keys only; relationships arrive with the service
    that needs them, together with an explicit eager-loading option."""
    for model in ALL_MODELS:
        assert not sa.inspect(model).relationships, model.__name__


def _unique_constraints(table_name: str) -> set[tuple[str, ...]]:
    table = Base.metadata.tables[table_name]
    found = {tuple(c.name for c in uc.columns) for uc in table.constraints if isinstance(uc, sa.UniqueConstraint)}
    found |= {tuple(ix.columns.keys()) for ix in table.indexes if ix.unique}
    return found


def test_documented_unique_constraints() -> None:
    assert ("tenant_id", "idem_key") in _unique_constraints("idempotency_records")
    assert ("provider", "event_id") in _unique_constraints("webhook_events")
    assert ("tenant_id", "period_start") in _unique_constraints("invoices")
    assert ("request_id",) in _unique_constraints("usage_records")
    assert ("key_prefix",) in _unique_constraints("api_keys")


def test_usage_records_has_no_unique_on_tenant_and_idempotency_key() -> None:
    """Decision P-8: a late retry after TTL expiry must not hit an IntegrityError."""
    assert ("tenant_id", "idempotency_key") not in _unique_constraints("usage_records")


def test_subscriptions_partial_unique_index() -> None:
    """docs/DATABASE.md: one live subscription per tenant."""
    indexes = Base.metadata.tables["subscriptions"].indexes
    match = [ix for ix in indexes if ix.name == "uq_subscriptions_one_live_per_tenant"]
    assert len(match) == 1
    index = match[0]
    assert index.unique is True
    assert [c.name for c in index.columns] == ["tenant_id"]
    where = str(index.dialect_options["postgresql"]["where"])
    assert "status" in where and "canceled" in where


def test_ledger_indexes_are_declared_with_distinct_names() -> None:
    names = [ix.name for ix in Base.metadata.tables["usage_records"].indexes]
    assert sorted(names) == [
        "ix_usage_records_tenant_requested_asc",
        "ix_usage_records_tenant_requested_desc",
    ]


def test_tenant_owned_tables_cascade_from_tenants() -> None:
    for table_name in (
        "api_keys",
        "subscriptions",
        "usage_counters",
        "usage_records",
        "idempotency_records",
        "invoices",
    ):
        table = Base.metadata.tables[table_name]
        fks = [fk for fk in table.foreign_keys if fk.column.table.name == "tenants"]
        assert fks, table_name
        for fk in fks:
            assert fk.ondelete == "CASCADE", f"{table_name}.{fk.parent.name}"


def test_webhook_events_has_no_tenant_column() -> None:
    """The ER diagram lists none; DATABASE.md calls the tenant link a non-FK.
    Adding the column is a schema change and needs owner approval."""
    assert "tenant_id" not in Base.metadata.tables["webhook_events"].columns


def test_check_constraints_from_database_md() -> None:
    def names(table_name: str) -> set[str]:
        return {
            c.name
            for c in Base.metadata.tables[table_name].constraints
            if isinstance(c, sa.CheckConstraint)
        }

    assert "ck_usage_records_total_tokens_matches_parts" in names("usage_records")
    assert "ck_invoices_total_matches_pricing" in names("invoices")
    assert "ck_subscriptions_status_valid" in names("subscriptions")
    assert "ck_plans_limits_non_negative" in names("plans")
    assert "ck_webhook_events_status_valid" in names("webhook_events")
    # payments.status has no documented value list, so no CHECK is invented.
    assert names("payments") == {"ck_payments_amount_non_negative"}
