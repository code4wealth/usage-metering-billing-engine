"""subscriptions - a tenant's plan plus billing status.

Source: docs/DATABASE.md "subscriptions": status IN ('active','past_due',
'unpaid','canceled'); partial unique index on (tenant_id) WHERE status <>
'canceled' so a tenant has exactly one live subscription. current_period_*
mirrors Stripe and is informational only - quota periods are always UTC
calendar months in usage_counters (decision D-11).
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TIMESTAMPTZ, UUID_TYPE, Base, new_uuid

LIVE_STATUSES = ("active", "past_due", "unpaid", "canceled")


class Subscription(Base):
    __tablename__ = "subscriptions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active', 'past_due', 'unpaid', 'canceled')", name="status_valid"
        ),
        # Explicit name: the default convention would collide with the plain
        # tenant_id index and would not express the partial predicate.
        Index(
            "uq_subscriptions_one_live_per_tenant",
            "tenant_id",
            unique=True,
            postgresql_where=text("status <> 'canceled'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    plan_id: Mapped[int] = mapped_column(ForeignKey("plans.id"), nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    stripe_subscription_id: Mapped[str | None] = mapped_column(Text, nullable=True, unique=True)
    current_period_start: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False)
    current_period_end: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False)
    # Entitlement lifetime is independent of the latest Stripe renewal period.
    started_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, server_default=func.now())
    ended_at: Mapped[datetime | None] = mapped_column(TIMESTAMPTZ)
