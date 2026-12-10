"""Only the authentication lookup starts without a verified tenant ID."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import RowMapping, case, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ApiKey


async def insert_key(session: AsyncSession, tenant_id: UUID, prefix: str, key_hash: str, label: str) -> UUID | None:
    statement = (
        insert(ApiKey)
        .values(tenant_id=tenant_id, key_prefix=prefix, key_hash=key_hash, label=label)
        .on_conflict_do_nothing(index_elements=[ApiKey.key_prefix])
        .returning(ApiKey.id)
    )
    return await session.scalar(statement)


async def list_keys(session: AsyncSession, tenant_id: UUID) -> Sequence[RowMapping]:
    statement = select(
        ApiKey.id, ApiKey.key_prefix.label("prefix"), ApiKey.label, ApiKey.created_at, ApiKey.last_used_at, ApiKey.revoked_at,
        case((ApiKey.revoked_at.is_(None), "active"), else_="revoked").label("status"),
    ).where(ApiKey.tenant_id == tenant_id).order_by(ApiKey.id)
    return (await session.execute(statement)).mappings().all()


async def revoke(session: AsyncSession, tenant_id: UUID, key_id: UUID) -> bool:
    statement = (update(ApiKey).where(ApiKey.tenant_id == tenant_id, ApiKey.id == key_id)
                 .values(revoked_at=func.coalesce(ApiKey.revoked_at, func.now())).returning(ApiKey.id))
    return await session.scalar(statement) is not None


async def for_authentication(session: AsyncSession, prefix: str) -> ApiKey | None:
    return await session.scalar(select(ApiKey).where(ApiKey.key_prefix == prefix))


async def touch(session: AsyncSession, tenant_id: UUID, key_id: UUID) -> None:
    await session.execute(
        update(ApiKey)
        .where(ApiKey.tenant_id == tenant_id, ApiKey.id == key_id, ApiKey.revoked_at.is_(None))
        .values(last_used_at=func.now())
    )
