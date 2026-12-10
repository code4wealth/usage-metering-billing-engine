"""invoices and payments - internal billing history mirrored from Stripe.

Source: docs/DATABASE.md "invoices / payments": invoices unique
(tenant_id, period_start); status IN ('draft','open','paid','past_due','void');
New statements charge only the base fee. The legacy flag preserves amounts
from revision 0001. A statement can have multiple Stripe receipts.

The unique (tenant_id, period_start) pair is what makes the month-end job
idempotent under `ON CONFLICT DO NOTHING` (invariant I13).
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, CheckConstraint, Date, ForeignKey, Text, UniqueConstraint, false
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import MICRO_USD, TIMESTAMPTZ, UUID_TYPE, Base, new_uuid


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        UniqueConstraint("tenant_id", "period_start", name="uq_invoices_tenant_period"),
        CheckConstraint(
            "status IN ('draft', 'open', 'paid', 'past_due', 'void')", name="status_valid"
        ),
        CheckConstraint(
            "total_micro_usd = base_fee_micro_usd + CASE WHEN legacy_total THEN usage_cost_micro_usd ELSE 0 END",
            name="total_matches_pricing",
        ),
        CheckConstraint(
            "usage_cost_micro_usd >= 0 AND base_fee_micro_usd >= 0 AND total_micro_usd >= 0",
            name="amounts_non_negative",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    subscription_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("subscriptions.id", ondelete="CASCADE"), nullable=False
    )
    period_start: Mapped[date] = mapped_column(Date, nullable=False)
    period_end: Mapped[date] = mapped_column(Date, nullable=False)
    usage_cost_micro_usd: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    base_fee_micro_usd: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    total_micro_usd: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    stripe_invoice_id: Mapped[str | None] = mapped_column(Text, nullable=True, unique=True)
    legacy_total: Mapped[bool] = mapped_column(Boolean, server_default=false())


class ProviderInvoice(Base):
    __tablename__ = "provider_invoices"
    __table_args__ = (CheckConstraint("amount_due_micro_usd >= 0 AND amount_paid_micro_usd >= 0",
                                      name="amounts_non_negative"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    invoice_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("invoices.id", ondelete="CASCADE"), index=True)
    stripe_invoice_id: Mapped[str] = mapped_column(Text, unique=True)
    status: Mapped[str] = mapped_column(Text)
    amount_due_micro_usd: Mapped[int] = mapped_column(MICRO_USD)
    amount_paid_micro_usd: Mapped[int] = mapped_column(MICRO_USD)


class Payment(Base):
    """Provider payment allocation, with optional links for historical rows."""

    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount_micro_usd >= 0", name="amount_non_negative"),
        UniqueConstraint("provider_invoice_id", "provider_payment_ref", name="uq_payments_receipt_ref"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False, index=True
    )
    amount_micro_usd: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    stripe_payment_intent_id: Mapped[str | None] = mapped_column(Text)
    paid_at: Mapped[datetime | None] = mapped_column(TIMESTAMPTZ, nullable=True)
    provider_invoice_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("provider_invoices.id"))
    provider_payment_ref: Mapped[str | None] = mapped_column(Text)
