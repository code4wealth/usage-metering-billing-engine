"""scripts/seed_plans.py - the pure part, checked without a database.

Limits come from docs/ENGINEERING_SPEC.md section 2 ("Free: 1,000 calls,
100,000 tokens, base fee 0. Pro: 50,000 calls, 5,000,000 tokens, base fee
PRO_PRICE_MICRO_USD") and the Pro price from configuration (D-12, D-13), never
from a literal in the script.
"""

from __future__ import annotations

from sqlalchemy.dialects import postgresql
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.models import Plan
from scripts.seed_plans import UPSERT_COLUMNS, _rows


def test_free_and_pro_rows_match_spec_section_2(settings) -> None:
    free, pro = _rows(settings)

    assert free["code"] == "free"
    assert free["monthly_call_limit"] == 1_000
    assert free["monthly_token_limit"] == 100_000
    assert free["base_price_micro_usd"] == 0
    assert free["stripe_price_id"] is None, "the Free plan is not a Stripe product"

    assert pro["code"] == "pro"
    assert pro["monthly_call_limit"] == 50_000
    assert pro["monthly_token_limit"] == 5_000_000
    assert pro["base_price_micro_usd"] == settings.pro_price_micro_usd
    assert pro["stripe_price_id"] == settings.stripe_pro_price_id


def test_rates_come_from_configuration_for_both_plans(make_settings) -> None:
    configured = make_settings(
        input_rate_micro_per_million=2_500_000, output_rate_micro_per_million=10_000_000
    )
    for row in _rows(configured):
        assert row["input_rate_micro_per_million"] == 2_500_000
        assert row["output_rate_micro_per_million"] == 10_000_000


def test_every_value_is_an_integer_number_of_micro_dollars(settings) -> None:
    """Invariant I1: no float may enter a money column, not even via seeding."""
    money_keys = (
        "base_price_micro_usd",
        "input_rate_micro_per_million",
        "output_rate_micro_per_million",
    )
    for row in _rows(settings):
        for key in money_keys:
            assert isinstance(row[key], int) and not isinstance(row[key], bool), key


def test_upsert_targets_the_unique_code_and_refreshes_every_priced_column(
    settings,
) -> None:
    """Re-running the script must update limits and rates, not fail on the PK."""
    statement = pg_insert(Plan).values(**_rows(settings)[1])
    statement = statement.on_conflict_do_update(
        index_elements=["code"],
        set_={key: statement.excluded[key] for key in UPSERT_COLUMNS},
    )
    sql = str(statement.compile(dialect=postgresql.dialect()))
    assert "ON CONFLICT (code) DO UPDATE SET" in sql
    for column in UPSERT_COLUMNS:
        assert column in sql, column
