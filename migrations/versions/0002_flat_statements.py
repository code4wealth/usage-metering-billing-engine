"""Keep legacy amounts; separate monthly statements from individual Stripe receipts."""

import sqlalchemy as sa
from alembic import op

revision = "0002_flat_statements"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    stamp = sa.DateTime(timezone=True)
    op.add_column("subscriptions", sa.Column("started_at", stamp, server_default=sa.func.now(), nullable=False))
    op.add_column("subscriptions", sa.Column("ended_at", stamp))
    # No lifetime existed in 0001. For the original signup use its creation
    # time; otherwise retain the best period bounds that 0001 actually stored.
    op.execute("""UPDATE subscriptions s SET started_at = CASE
        WHEN s.stripe_subscription_id IS NULL AND NOT EXISTS
          (SELECT 1 FROM subscriptions other WHERE other.tenant_id = s.tenant_id AND other.id <> s.id)
        THEN t.created_at ELSE s.current_period_start END,
        ended_at = CASE WHEN s.status = 'canceled' THEN s.current_period_end END
        FROM tenants t WHERE s.tenant_id = t.id""")
    op.add_column("invoices", sa.Column("legacy_total", sa.Boolean(), server_default=sa.true(), nullable=False))
    op.alter_column("invoices", "legacy_total", server_default=sa.false())
    op.drop_constraint(op.f("ck_invoices_total_is_usage_plus_base"), "invoices", type_="check")
    op.create_check_constraint("total_matches_pricing", "invoices",
        "total_micro_usd = base_fee_micro_usd + CASE WHEN legacy_total THEN usage_cost_micro_usd ELSE 0 END")
    op.create_table("provider_invoices",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("invoice_id", sa.UUID(), sa.ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False),
        sa.Column("stripe_invoice_id", sa.Text(), nullable=False, unique=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("amount_due_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("amount_paid_micro_usd", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("amount_due_micro_usd >= 0 AND amount_paid_micro_usd >= 0", name="amounts_non_negative"),
    )
    op.create_index("ix_provider_invoices_invoice_id", "provider_invoices", ["invoice_id"])
    op.add_column("payments", sa.Column("provider_invoice_id", sa.UUID(), sa.ForeignKey("provider_invoices.id")))
    op.execute("""INSERT INTO provider_invoices
        (id, invoice_id, stripe_invoice_id, status, amount_due_micro_usd, amount_paid_micro_usd)
        SELECT i.id, i.id, i.stripe_invoice_id, i.status, i.total_micro_usd,
               COALESCE((SELECT sum(p.amount_micro_usd) FROM payments p WHERE p.invoice_id = i.id AND p.paid_at IS NOT NULL), 0)
        FROM invoices i WHERE i.stripe_invoice_id IS NOT NULL""")
    op.execute("""UPDATE payments p SET provider_invoice_id = r.id FROM provider_invoices r
                  WHERE r.invoice_id = p.invoice_id""")


def downgrade() -> None:
    # Refuse an unrepresentable downgrade rather than reprice or discard receipts.
    op.execute("""DO $$ BEGIN IF EXISTS (SELECT 1 FROM invoices
                  WHERE total_micro_usd <> base_fee_micro_usd + usage_cost_micro_usd)
                  OR EXISTS (SELECT 1 FROM provider_invoices r JOIN invoices i ON i.id = r.invoice_id
                             WHERE r.stripe_invoice_id IS DISTINCT FROM i.stripe_invoice_id)
                  THEN RAISE EXCEPTION '0001 cannot represent these statements or receipts; keep revision 0002';
                  END IF; END $$""")
    op.drop_column("payments", "provider_invoice_id")
    op.drop_table("provider_invoices")
    op.drop_constraint(op.f("ck_invoices_total_matches_pricing"), "invoices", type_="check")
    op.create_check_constraint("total_is_usage_plus_base", "invoices", "total_micro_usd = usage_cost_micro_usd + base_fee_micro_usd")
    op.drop_column("invoices", "legacy_total")
    op.drop_column("subscriptions", "ended_at")
    op.drop_column("subscriptions", "started_at")
