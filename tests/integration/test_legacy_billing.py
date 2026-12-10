from uuid import uuid4

import pytest
from alembic import command
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.integration


def test_upgrade_keeps_existing_amounts_and_refuses_lossy_downgrade(alembic_cfg, sync_engine):
    assert set(inspect(sync_engine).get_table_names()) <= {"alembic_version"}
    command.upgrade(alembic_cfg, "0001_initial_schema")
    ids = {name: uuid4() for name in ["tenant", "sub", "invoice", "payment"]}
    try:
        with sync_engine.begin() as conn:
            conn.execute(text("INSERT INTO tenants VALUES (:tenant, 'Old', 'legacy@example.test', NULL, now())"), ids)
            conn.execute(text("""INSERT INTO plans (id, code, monthly_call_limit, monthly_token_limit, base_price_micro_usd,
                input_rate_micro_per_million, output_rate_micro_per_million) VALUES (1, 'pro', 100, 1000, 20000000, 1, 2)"""))
            conn.execute(text("""INSERT INTO subscriptions (id, tenant_id, plan_id, status, current_period_start, current_period_end)
                VALUES (:sub, :tenant, 1, 'active', '2026-01-01', '2026-02-01')"""), ids)
            conn.execute(text("""INSERT INTO invoices (id, tenant_id, subscription_id, period_start, period_end, usage_cost_micro_usd,
                base_fee_micro_usd, total_micro_usd, status, stripe_invoice_id)
                VALUES (:invoice, :tenant, :sub, '2026-01-01', '2026-02-01', 450, 20000000, 20000450, 'paid', 'in_legacy')"""), ids)
            conn.execute(text("""INSERT INTO payments (id, invoice_id, amount_micro_usd, status, paid_at)
                VALUES (:payment, :invoice, 20000450, 'paid', now())"""), ids)
        command.upgrade(alembic_cfg, "head")
        with sync_engine.begin() as conn:
            assert conn.execute(text("SELECT legacy_total, usage_cost_micro_usd, total_micro_usd FROM invoices")).one() == (True, 450, 20000450)
            assert conn.execute(text("""SELECT p.amount_micro_usd, r.stripe_invoice_id FROM payments p
                                      JOIN provider_invoices r ON r.id = p.provider_invoice_id""")).one() == (20000450, "in_legacy")
            conn.execute(text("""INSERT INTO invoices (id, tenant_id, subscription_id, period_start, period_end, usage_cost_micro_usd,
                base_fee_micro_usd, total_micro_usd, status) VALUES (gen_random_uuid(), :tenant, :sub, '2026-02-01',
                '2026-03-01', 450, 49000000, 49000000, 'draft')"""), ids)
        with pytest.raises(DBAPIError, match="0001 cannot represent"):
            command.downgrade(alembic_cfg, "0001_initial_schema")
        with sync_engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM invoices")) == 2
    finally:
        with sync_engine.begin() as conn:
            conn.execute(text("DELETE FROM tenants WHERE id = :tenant"), ids)
        command.downgrade(alembic_cfg, "base")
