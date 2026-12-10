from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import Date, RowMapping, cast, func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Invoice, Payment, ProviderInvoice, UsageRecord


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


async def history(session: AsyncSession, tenant_id: UUID, limit: int, after: tuple[datetime, UUID] | None,
                  start: datetime | None, end: datetime | None) -> Sequence[UsageRecord]:
    stmt = select(UsageRecord).where(UsageRecord.tenant_id == tenant_id)
    if start is not None:
        stmt = stmt.where(UsageRecord.requested_at >= start)
    if end is not None:
        stmt = stmt.where(UsageRecord.requested_at < end)
    if after is not None:
        stmt = stmt.where(tuple_(UsageRecord.requested_at, UsageRecord.id) < after)
    return (await session.scalars(stmt.order_by(UsageRecord.requested_at.desc(), UsageRecord.id.desc()).limit(limit))).all()


async def statements(session: AsyncSession, tenant_id: UUID) -> Sequence[Invoice]:
    return (await session.scalars(select(Invoice).where(Invoice.tenant_id == tenant_id)
                                 .order_by(Invoice.period_start.desc()))).all()


async def receipts(session: AsyncSession, tenant_id: UUID) -> Sequence[ProviderInvoice]:
    return (await session.scalars(select(ProviderInvoice).join(Invoice).where(Invoice.tenant_id == tenant_id)
                                 .order_by(ProviderInvoice.stripe_invoice_id))).all()


async def payments(session: AsyncSession, tenant_id: UUID) -> Sequence[Payment]:
    return (await session.scalars(select(Payment).join(Invoice).where(Invoice.tenant_id == tenant_id)
                                 .order_by(Payment.paid_at, Payment.id))).all()
