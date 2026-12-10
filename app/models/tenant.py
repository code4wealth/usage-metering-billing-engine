"""tenants - the customer account and the tenant-isolation boundary.

Columns from the ER diagram: id, name, email, stripe_customer_id, created_at.
Constraints from docs/DATABASE.md: email unique; stripe_customer_id unique and
nullable. Invariant I3: tenant_id always comes from the verified API key.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TIMESTAMPTZ, UUID_TYPE, Base, new_uuid, utcnow


class Tenant(Base):
    __tablename__ = "tenants"

    id: Mapped[uuid.UUID] = mapped_column(UUID_TYPE, primary_key=True, default=new_uuid)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    email: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    stripe_customer_id: Mapped[str | None] = mapped_column(Text, nullable=True, unique=True)
    created_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False, default=utcnow)
