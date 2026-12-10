from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import IdempotencyRecord as Record


async def claim(session: AsyncSession, tenant_id: UUID, key: str, digest: str, now: datetime,
                expires_at: datetime) -> tuple[UUID | None, Record | None]:
    scope = (Record.tenant_id == tenant_id, Record.idem_key == key)
    while True:
        await session.execute(delete(Record).where(*scope, Record.expires_at <= now))
        statement = (insert(Record).values(tenant_id=tenant_id, idem_key=key, request_hash=digest,
                     state="in_progress", expires_at=expires_at).on_conflict_do_nothing(
                     index_elements=[Record.tenant_id, Record.idem_key]).returning(Record.id))
        claim_id = await session.scalar(statement)
        if claim_id is not None:
            return claim_id, None
        existing = await session.scalar(select(Record).where(*scope).with_for_update())
        # A purge or another late retry can win between the conflict and this read.
        if existing is not None and existing.expires_at > now:
            return None, existing


async def complete(session: AsyncSession, tenant_id: UUID, claim_id: UUID, body: dict) -> None:
    await session.execute(update(Record).where(Record.tenant_id == tenant_id, Record.id == claim_id)
                          .values(state="completed", response_status=200, response_body=body))


async def purge(session: AsyncSession, now: datetime) -> None:
    await session.execute(delete(Record).where(Record.expires_at < now))
