"""Tenant and Free-signup persistence. The service owns the transaction."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Plan, Subscription, Tenant


async def create(session: AsyncSession, name: str, email: str) -> UUID:
    statement = insert(Tenant).values(name=name, email=email).returning(Tenant.id)
    return (await session.execute(statement)).scalar_one()


async def add_free_subscription(
    session: AsyncSession, tenant_id: UUID, start: datetime, end: datetime, started_at: datetime
) -> None:
    plan_id = (await session.execute(select(Plan.id).where(Plan.code == "free"))).scalar_one()
    await session.execute(
        insert(Subscription).values(
            tenant_id=tenant_id, plan_id=plan_id, status="active",
            current_period_start=start, current_period_end=end, started_at=started_at,
        )
    )


async def get(session: AsyncSession, tenant_id: UUID) -> Tenant | None:
    return await session.get(Tenant, tenant_id)


async def lock(session: AsyncSession, tenant_id: UUID, *, shared: bool = False) -> Tenant:
    statement = select(Tenant).where(Tenant.id == tenant_id).with_for_update(read=shared)
    return (await session.execute(statement.execution_options(populate_existing=True))).scalar_one()


async def update_profile(
    session: AsyncSession, tenant_id: UUID, name: str | None, email: str | None
) -> Tenant | None:
    values = {}
    if name is not None:
        values["name"] = name
    if email is not None:
        values["email"] = email
    statement = update(Tenant).where(Tenant.id == tenant_id).values(**values).returning(Tenant)
    return (await session.execute(statement)).scalar_one_or_none()
