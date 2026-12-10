"""Declarative base, shared column types, and the constraint naming convention.

Source: docs/ARCHITECTURE.md section 12 ("db/: engine, session, base"),
docs/DATABASE.md ("All timestamps TIMESTAMPTZ stored in UTC. All money BIGINT
micro-dollars. Primary keys are UUIDs (v4) unless noted.").

The naming convention is not cosmetic: without it PostgreSQL invents names for
CHECK constraints and indexes, and Alembic autogenerate then reports spurious
renames on every run.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import BigInteger, DateTime, MetaData
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import DeclarativeBase

NAMING_CONVENTION: dict[str, str] = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

#: PostgreSQL TIMESTAMPTZ - every timestamp column in the schema uses this.
TIMESTAMPTZ = DateTime(timezone=True)

#: PostgreSQL BIGINT - every money column is integer micro-dollars (invariant I1).
MICRO_USD = BigInteger

#: PostgreSQL native UUID, returned to Python as uuid.UUID.
UUID_TYPE = PG_UUID(as_uuid=True)


def utcnow() -> datetime:
    """Timezone-aware UTC now. `datetime.utcnow()` is deprecated on 3.12."""
    return datetime.now(timezone.utc)


def new_uuid() -> uuid.UUID:
    """UUID v4, as docs/DATABASE.md fixes for every surrogate primary key."""
    return uuid.uuid4()


class Base(DeclarativeBase):
    """Single registry for all 10 tables; Alembic targets Base.metadata."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)
