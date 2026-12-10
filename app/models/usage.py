"""usage_counters (atomic monthly totals) and usage_records (append-only ledger).

Source: docs/DATABASE.md and docs/ENGINEERING_SPEC.md sections 4, 5, 7.

usage_counters has the composite PK (tenant_id, period_start) that the quota
gate's single conditional UPDATE targets (invariant I4).

usage_records is APPEND-ONLY (invariant I7): no code path may UPDATE or DELETE
a ledger row. It carries cost_micro_usd, which is why the pricing pure
functions land in Phase 7 (decision D-16).
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import MICRO_USD, TIMESTAMPTZ, UUID_TYPE, Base, new_uuid, utcnow


class UsageCounter(Base):
    __tablename__ = "usage_counters"
    __table_args__ = (
        CheckConstraint("api_calls_used >= 0", name="api_calls_used_non_negative"),
        CheckConstraint("tokens_used >= 0", name="tokens_used_non_negative"),
    )

    # Composite PK: one row per tenant per UTC calendar month (D-11).
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    period_start: Mapped[date] = mapped_column(Date, primary_key=True)
    api_calls_used: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_used: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)


class UsageRecord(Base):
    __tablename__ = "usage_records"
    __table_args__ = (
        CheckConstraint(
            "total_tokens = input_tokens + output_tokens", name="total_tokens_matches_parts"
        ),
        CheckConstraint(
            "input_tokens >= 0 AND output_tokens >= 0 AND total_tokens >= 0",
            name="tokens_non_negative",
        ),
        CheckConstraint("cost_micro_usd >= 0", name="cost_non_negative"),
        CheckConstraint("call_count >= 0", name="call_count_non_negative"),
        CheckConstraint("status IN ('succeeded', 'failed')", name="status_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    api_key_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("api_keys.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, nullable=False, unique=True)
    endpoint: Mapped[str] = mapped_column(Text, nullable=False)
    requested_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False, default=utcnow)
    call_count: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=1)
    input_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    total_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    cost_micro_usd: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    input_rate_micro_per_million: Mapped[int | None] = mapped_column(MICRO_USD)
    output_rate_micro_per_million: Mapped[int | None] = mapped_column(MICRO_USD)
    # Informational only - no unique constraint here (decision P-8).
    idempotency_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(Text, nullable=False)


# Both ledger indexes are declared here, not in __table_args__, because the DESC
# one needs a column expression that only exists after the class body is built.
# Explicit names: both start with tenant_id, so the default naming convention
# would generate the same name twice and PostgreSQL would reject the second.
Index(
    "ix_usage_records_tenant_requested_desc",
    UsageRecord.tenant_id,
    UsageRecord.requested_at.desc(),
)
Index("ix_usage_records_tenant_requested_asc", UsageRecord.tenant_id, UsageRecord.requested_at)
