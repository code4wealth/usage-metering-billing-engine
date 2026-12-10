"""webhook_events - provider event dedupe and audit (invariant I8).

Unique (provider, event_id); status IN ('received','processed','failed',
'ignored'). NOTE: docs/DATABASE.md says webhook_events "optionally relate to a
tenant (not an FK)" but the ER diagram lists no tenant_id column, so no such
column is created here - adding one is a schema change and needs owner approval
(CLAUDE.md section 7).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TIMESTAMPTZ, UUID_TYPE, Base, new_uuid, utcnow


class WebhookEvent(Base):
    __tablename__ = "webhook_events"
    __table_args__ = (
        UniqueConstraint("provider", "event_id", name="uq_webhook_provider_event"),
        CheckConstraint(
            "status IN ('received', 'processed', 'failed', 'ignored')", name="status_valid"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    provider: Mapped[str] = mapped_column(Text, nullable=False)
    event_id: Mapped[str] = mapped_column(Text, nullable=False)
    event_type: Mapped[str] = mapped_column(Text, nullable=False)
    # Raw payload is kept for audit; never logged in full (I11 - may hold PII).
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    received_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False, default=utcnow)
    processed_at: Mapped[datetime | None] = mapped_column(TIMESTAMPTZ, nullable=True)
