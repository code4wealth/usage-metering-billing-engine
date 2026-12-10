"""Identify an actual Stripe payment allocation within its provider receipt.

A single PaymentIntent can be allocated to more than one Stripe invoice. Keep
the original intent IDs and amounts, including payments with no provider link.
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_receipt_payments"
down_revision = "0002_flat_statements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("payments", sa.Column("provider_payment_ref", sa.Text()))
    op.execute("""UPDATE payments SET provider_payment_ref = stripe_payment_intent_id
                  WHERE provider_invoice_id IS NOT NULL""")
    op.drop_constraint("uq_payments_stripe_payment_intent_id", "payments", type_="unique")
    op.create_unique_constraint("uq_payments_receipt_ref", "payments", ["provider_invoice_id", "provider_payment_ref"])


def downgrade() -> None:
    op.execute("""DO $$ BEGIN IF EXISTS (SELECT 1 FROM payments WHERE provider_payment_ref IS NOT NULL
                   AND provider_payment_ref IS DISTINCT FROM stripe_payment_intent_id)
                   OR EXISTS (SELECT 1 FROM payments WHERE stripe_payment_intent_id IS NOT NULL
                   GROUP BY stripe_payment_intent_id HAVING count(*) > 1)
                   THEN RAISE EXCEPTION '0002 cannot represent these payment allocations';
                   END IF; END $$""")
    op.drop_constraint("uq_payments_receipt_ref", "payments", type_="unique")
    op.create_unique_constraint("uq_payments_stripe_payment_intent_id", "payments", ["stripe_payment_intent_id"])
    op.drop_column("payments", "provider_payment_ref")
