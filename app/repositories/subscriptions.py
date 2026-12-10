from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Plan, Subscription


async def plans(session: AsyncSession) -> Sequence[Plan]:
    return (await session.scalars(select(Plan).where(Plan.code.in_(("free", "pro"))).order_by(Plan.code))).all()


async def current(session: AsyncSession, tenant_id: UUID) -> tuple[Subscription, Plan]:
    statement = (select(Subscription, Plan).join(Plan, Plan.id == Subscription.plan_id)
                 .where(Subscription.tenant_id == tenant_id, Subscription.status != "canceled"))
    subscription, plan = (await session.execute(statement.execution_options(populate_existing=True))).one()
    return subscription, plan


async def by_provider(session: AsyncSession, tenant_id: UUID, stripe_id: str) -> Subscription | None:
    return await session.scalar(select(Subscription).where(Subscription.tenant_id == tenant_id,
                                Subscription.stripe_subscription_id == stripe_id))


async def transition(session: AsyncSession, tenant_id: UUID, sub_id: UUID, **values) -> None:
    await session.execute(update(Subscription).where(Subscription.tenant_id == tenant_id, Subscription.id == sub_id,
                          Subscription.status != "canceled").values(**values))


async def add_pro(session: AsyncSession, tenant_id: UUID, stripe_id: str, started_at: datetime, **values) -> None:
    plan_id = (await session.scalars(select(Plan.id).where(Plan.code == "pro"))).one()
    session.add(Subscription(tenant_id=tenant_id, plan_id=plan_id, stripe_subscription_id=stripe_id,
                             started_at=started_at, **values))
    await session.flush()
