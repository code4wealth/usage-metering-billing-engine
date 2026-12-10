"""The provider inbox is global. Only signed subscription IDs can resolve tenant ownership here."""

from uuid import UUID

from sqlalchemy import literal_column, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Subscription, WebhookEvent


async def receive(session: AsyncSession, event: dict) -> WebhookEvent:
    await session.execute(insert(WebhookEvent).values(provider="stripe", event_id=event["id"],
        event_type=event["type"], payload=event, status="received").on_conflict_do_nothing(
        index_elements=[WebhookEvent.provider, WebhookEvent.event_id]))
    return await get(session, event["id"])


async def get(session: AsyncSession, event_id: str, *, lock: bool = False) -> WebhookEvent:
    stmt = select(WebhookEvent).where(WebhookEvent.provider == "stripe", WebhookEvent.event_id == event_id)
    if lock:
        stmt = stmt.with_for_update()
    return (await session.scalars(stmt.execution_options(populate_existing=True))).one()


async def mark_failed(session: AsyncSession, event_id: str) -> None:
    await session.execute(update(WebhookEvent).where(WebhookEvent.provider == "stripe", WebhookEvent.event_id == event_id,
        WebhookEvent.status.in_(("received", "failed"))).values(status="failed"))


async def binding(session: AsyncSession, stripe_id: str) -> tuple[UUID, str] | None:
    # xmin changes on any local update. If another worker applied a snapshot
    # during our network call, refetch rather than apply a stale live response.
    return (await session.execute(select(Subscription.tenant_id, literal_column("xmin::text"))
            .where(Subscription.stripe_subscription_id == stripe_id))).tuples().one_or_none()
