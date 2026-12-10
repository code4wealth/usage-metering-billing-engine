from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import Date, RowMapping, String, cast, func, or_, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.models import ApiKey, Invoice, Payment, Plan, ProviderInvoice, Subscription, UsageRecord


async def daily_usage(session: AsyncSession, tenant_id: UUID, start: datetime, end: datetime) -> Sequence[RowMapping]:
    day = cast(func.timezone("UTC", UsageRecord.requested_at), Date).label("day")
    query = select(day, func.sum(UsageRecord.call_count).label("calls"),
                   func.sum(UsageRecord.input_tokens).label("input_tokens"),
                   func.sum(UsageRecord.output_tokens).label("output_tokens"),
                   func.sum(UsageRecord.cost_micro_usd).label("cost_micro_usd")).where(
        UsageRecord.tenant_id == tenant_id, UsageRecord.status == "succeeded",
        UsageRecord.requested_at >= start, UsageRecord.requested_at < end,
    ).group_by(day)
    return (await session.execute(query)).mappings().all()


def history_filter(tenant_id: UUID, start: datetime | None, end: datetime | None, prefix: str) -> list[ColumnElement[bool]]:
    conditions = [UsageRecord.tenant_id == tenant_id]
    if start is not None:
        conditions.append(UsageRecord.requested_at >= start)
    if end is not None:
        conditions.append(UsageRecord.requested_at < end)
    if prefix:
        conditions.append(or_(cast(UsageRecord.request_id, String).startswith(prefix.lower(), autoescape=True),
                              UsageRecord.idempotency_key.startswith(prefix, autoescape=True)))
    return conditions


async def history_counts(session: AsyncSession, conditions: list[ColumnElement[bool]]) -> dict[str, int]:
    query = select(UsageRecord.status, func.count()).where(*conditions).group_by(UsageRecord.status)
    return dict((await session.execute(query)).tuples().all())


async def history(session: AsyncSession, conditions: list[ColumnElement[bool]], limit: int, after: tuple[datetime, UUID] | None,
                  status: str | None) -> Sequence[RowMapping]:
    stmt = select(*UsageRecord.__table__.c, ApiKey.key_prefix.label('api_key_prefix')).join(
        ApiKey, (ApiKey.id == UsageRecord.api_key_id) & (ApiKey.tenant_id == UsageRecord.tenant_id)).where(*conditions)
    if status:
        stmt = stmt.where(UsageRecord.status == status)
    if after is not None:
        stmt = stmt.where(tuple_(UsageRecord.requested_at, UsageRecord.id) < after)
    return (await session.execute(stmt.order_by(UsageRecord.requested_at.desc(), UsageRecord.id.desc()).limit(limit))).mappings().all()


async def statements(session: AsyncSession, tenant_id: UUID) -> Sequence[RowMapping]:
    month = cast(func.date_trunc('month', func.timezone('UTC', UsageRecord.requested_at)), Date)
    ledger = select(month.label('period'), func.sum(UsageRecord.cost_micro_usd).label('cost')).where(
        UsageRecord.tenant_id == tenant_id, UsageRecord.status == 'succeeded').group_by(month).subquery()
    query = select(*Invoice.__table__.c, Plan.code.label('plan'), func.coalesce(ledger.c.cost, 0).label('ledger_cost_micro_usd')).join(
        Subscription, (Subscription.id == Invoice.subscription_id) & (Subscription.tenant_id == tenant_id)).join(
        Plan, Plan.id == Subscription.plan_id).outerjoin(ledger, ledger.c.period == Invoice.period_start).where(
        Invoice.tenant_id == tenant_id).order_by(Invoice.period_start.desc())
    return (await session.execute(query)).mappings().all()


async def receipts(session: AsyncSession, tenant_id: UUID) -> Sequence[ProviderInvoice]:
    return (await session.scalars(select(ProviderInvoice).join(Invoice).where(Invoice.tenant_id == tenant_id)
                                 .order_by(ProviderInvoice.stripe_invoice_id))).all()


async def payments(session: AsyncSession, tenant_id: UUID) -> Sequence[Payment]:
    return (await session.scalars(select(Payment).join(Invoice).where(Invoice.tenant_id == tenant_id)
                                 .order_by(Payment.paid_at, Payment.id))).all()
