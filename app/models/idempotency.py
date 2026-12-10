"""idempotency_records - dedupe retries (decision P-7, spec section 6).

Unique (tenant_id, idem_key). request_hash is SHA-256 of
method + "\\n" + path + "\\n" + canonical_json(body). state is 'in_progress'
or 'completed'; in v1 'in_progress' only ever exists inside the owning
uncommitted transaction, which is why 409 idempotency_in_progress is reserved
and never emitted. expires_at drives the daily 03:00 UTC purge job (spec 10b).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Integer, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TIMESTAMPTZ, UUID_TYPE, Base, new_uuid


class IdempotencyRecord(Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (
        UniqueConstraint("tenant_id", "idem_key", name="uq_idempotency_tenant_key"),
        CheckConstraint("state IN ('in_progress', 'completed')", name="state_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    idem_key: Mapped[str] = mapped_column(Text, nullable=False)
    request_hash: Mapped[str] = mapped_column(Text, nullable=False)
    state: Mapped[str] = mapped_column(Text, nullable=False)
    response_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    response_body: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False)
