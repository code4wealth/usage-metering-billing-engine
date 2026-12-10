"""initial schema: all 10 tables from docs/DATABASE.md

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-10

Hand-reviewed against the ER diagram in docs/diagrams/src/11_er_diagram.dot and
the constraints in docs/DATABASE.md. Tables are created in foreign-key
dependency order and dropped in reverse.

Deliberate choices, all traceable to a source document:
  * UUID v4 primary keys, PostgreSQL native UUID type (docs/DATABASE.md).
  * TIMESTAMPTZ for every timestamp, BIGINT for every money column (I1).
  * No ORM relationships yet, so no lazy-load surprises under asyncio (I10).
  * usage_records is append-only (I7): nothing here grants UPDATE or DELETE.
  * subscriptions gets a PARTIAL unique index on (tenant_id) WHERE
    status <> 'canceled' so a tenant has exactly one live subscription.
  * usage_records gets both the (tenant_id, requested_at DESC) history index
    and the (tenant_id, requested_at) period-sum index that DATABASE.md asks
    for, with explicit names because the default convention would collide.
  * payments.status has NO check constraint: the docs fix no value list, and
    inventing one would be a schema change (CLAUDE.md section 7).
  * webhook_events has NO tenant_id column: DATABASE.md mentions an optional
    non-FK link, but the ER diagram lists no such column. Flagged for a
    decision rather than guessed.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plans",
        sa.Column("id", sa.SmallInteger(), autoincrement=True, nullable=False),
        sa.Column("code", sa.Text(), nullable=False),
        sa.Column("monthly_call_limit", sa.Integer(), nullable=False),
        sa.Column("monthly_token_limit", sa.BigInteger(), nullable=False),
        sa.Column("base_price_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("input_rate_micro_per_million", sa.BigInteger(), nullable=False),
        sa.Column("output_rate_micro_per_million", sa.BigInteger(), nullable=False),
        sa.Column("stripe_price_id", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_plans"),
        sa.UniqueConstraint("code", name="uq_plans_code"),
        sa.CheckConstraint(
            "monthly_call_limit >= 0 AND monthly_token_limit >= 0",
            name="limits_non_negative",
        ),
        sa.CheckConstraint(
            "base_price_micro_usd >= 0 AND input_rate_micro_per_million >= 0 "
            "AND output_rate_micro_per_million >= 0",
            name="prices_non_negative",
        ),
    )

    op.create_table(
        "tenants",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("email", sa.Text(), nullable=False),
        sa.Column("stripe_customer_id", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_tenants"),
        sa.UniqueConstraint("email", name="uq_tenants_email"),
        sa.UniqueConstraint("stripe_customer_id", name="uq_tenants_stripe_customer_id"),
    )

    op.create_table(
        "webhook_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("provider", sa.Text(), nullable=False),
        sa.Column("event_id", sa.Text(), nullable=False),
        sa.Column("event_type", sa.Text(), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_webhook_events"),
        sa.UniqueConstraint("provider", "event_id", name="uq_webhook_provider_event"),
        sa.CheckConstraint(
            "status IN ('received', 'processed', 'failed', 'ignored')",
            name="status_valid",
        ),
    )

    op.create_table(
        "api_keys",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("key_prefix", sa.Text(), nullable=False),
        sa.Column("key_hash", sa.Text(), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_api_keys"),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name="fk_api_keys_tenant_id_tenants",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("key_prefix", name="uq_api_keys_key_prefix"),
    )
    op.create_index("ix_api_keys_tenant_id", "api_keys", ["tenant_id"])

    op.create_table(
        "idempotency_records",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("idem_key", sa.Text(), nullable=False),
        sa.Column("request_hash", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("response_status", sa.Integer(), nullable=True),
        sa.Column("response_body", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_idempotency_records"),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name="fk_idempotency_records_tenant_id_tenants",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("tenant_id", "idem_key", name="uq_idempotency_tenant_key"),
        sa.CheckConstraint(
            "state IN ('in_progress', 'completed')",
            name="state_valid",
        ),
    )

    op.create_table(
        "subscriptions",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("plan_id", sa.SmallInteger(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("stripe_subscription_id", sa.Text(), nullable=True),
        sa.Column("current_period_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("current_period_end", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_subscriptions"),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name="fk_subscriptions_tenant_id_tenants",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["plan_id"], ["plans.id"], name="fk_subscriptions_plan_id_plans"
        ),
        sa.UniqueConstraint(
            "stripe_subscription_id", name="uq_subscriptions_stripe_subscription_id"
        ),
        sa.CheckConstraint(
            "status IN ('active', 'past_due', 'unpaid', 'canceled')",
            name="status_valid",
        ),
    )
    op.create_index(
        "uq_subscriptions_one_live_per_tenant",
        "subscriptions",
        ["tenant_id"],
        unique=True,
        postgresql_where=sa.text("status <> 'canceled'"),
    )

    op.create_table(
        "usage_counters",
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("api_calls_used", sa.Integer(), nullable=False),
        sa.Column("tokens_used", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("tenant_id", "period_start", name="pk_usage_counters"),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name="fk_usage_counters_tenant_id_tenants",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("api_calls_used >= 0", name="api_calls_used_non_negative"),
        sa.CheckConstraint("tokens_used >= 0", name="tokens_used_non_negative"),
    )

    op.create_table(
        "invoices",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("subscription_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("usage_cost_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("base_fee_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("total_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("stripe_invoice_id", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_invoices"),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name="fk_invoices_tenant_id_tenants",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["subscription_id"], ["subscriptions.id"],
            name="fk_invoices_subscription_id_subscriptions", ondelete="CASCADE",
        ),
        sa.UniqueConstraint("tenant_id", "period_start", name="uq_invoices_tenant_period"),
        sa.UniqueConstraint("stripe_invoice_id", name="uq_invoices_stripe_invoice_id"),
        sa.CheckConstraint(
            "status IN ('draft', 'open', 'paid', 'past_due', 'void')",
            name="status_valid",
        ),
        sa.CheckConstraint(
            "total_micro_usd = usage_cost_micro_usd + base_fee_micro_usd",
            name="total_is_usage_plus_base",
        ),
        sa.CheckConstraint(
            "usage_cost_micro_usd >= 0 AND base_fee_micro_usd >= 0 AND total_micro_usd >= 0",
            name="amounts_non_negative",
        ),
    )

    op.create_table(
        "usage_records",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("api_key_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("request_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("call_count", sa.SmallInteger(), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("total_tokens", sa.Integer(), nullable=False),
        sa.Column("cost_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("idempotency_key", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_usage_records"),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name="fk_usage_records_tenant_id_tenants",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["api_key_id"], ["api_keys.id"], name="fk_usage_records_api_key_id_api_keys",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("request_id", name="uq_usage_records_request_id"),
        sa.CheckConstraint(
            "total_tokens = input_tokens + output_tokens",
            name="total_tokens_matches_parts",
        ),
        sa.CheckConstraint(
            "input_tokens >= 0 AND output_tokens >= 0 AND total_tokens >= 0",
            name="tokens_non_negative",
        ),
        sa.CheckConstraint("cost_micro_usd >= 0", name="cost_non_negative"),
        sa.CheckConstraint("call_count >= 0", name="call_count_non_negative"),
        sa.CheckConstraint(
            "status IN ('succeeded', 'failed')", name="status_valid"
        ),
    )
    op.create_index(
        "ix_usage_records_tenant_requested_asc", "usage_records", ["tenant_id", "requested_at"]
    )
    op.create_index(
        "ix_usage_records_tenant_requested_desc",
        "usage_records",
        ["tenant_id", sa.text("requested_at DESC")],
    )

    op.create_table(
        "payments",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("invoice_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("amount_micro_usd", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("stripe_payment_intent_id", sa.Text(), nullable=True),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_payments"),
        sa.ForeignKeyConstraint(
            ["invoice_id"], ["invoices.id"], name="fk_payments_invoice_id_invoices",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "stripe_payment_intent_id", name="uq_payments_stripe_payment_intent_id"
        ),
        sa.CheckConstraint("amount_micro_usd >= 0", name="amount_non_negative"),
    )
    op.create_index("ix_payments_invoice_id", "payments", ["invoice_id"])


def downgrade() -> None:
    op.drop_index("ix_payments_invoice_id", table_name="payments")
    op.drop_table("payments")
    op.drop_index("ix_usage_records_tenant_requested_desc", table_name="usage_records")
    op.drop_index("ix_usage_records_tenant_requested_asc", table_name="usage_records")
    op.drop_table("usage_records")
    op.drop_table("invoices")
    op.drop_table("usage_counters")
    op.drop_index("uq_subscriptions_one_live_per_tenant", table_name="subscriptions")
    op.drop_table("subscriptions")
    op.drop_table("idempotency_records")
    op.drop_index("ix_api_keys_tenant_id", table_name="api_keys")
    op.drop_table("api_keys")
    op.drop_table("webhook_events")
    op.drop_table("tenants")
    op.drop_table("plans")
