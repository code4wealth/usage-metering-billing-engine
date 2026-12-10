"""Tenant reports remain available even when metered requests are blocked."""

import base64
import binascii
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import VALIDATION_ERROR, AppError
from app.db.base import utcnow
from app.repositories import billing, reports, subscriptions, tenants, usage
from app.schemas.reports import (AuditEntry, AuditPage, BillingSummary, CurrentUsage, DailyUsage, HistoryPage, LedgerEntry, PaymentInfo,
                                ReceiptInfo, StatementInfo, UsageOverview)
from app.utils.time import month_bounds


async def current_usage(session: AsyncSession, tenant_id: UUID, *, overview_rate: int | None = None) -> CurrentUsage:
    now = utcnow()
    start, end = month_bounds(now)
    if overview_rate is not None:
        # Counters and ledger splits must describe the same commits even under active metering.
        await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    _, plan = await subscriptions.current(session, tenant_id)
    calls, tokens = await usage.counts(session, tenant_id, start.date())
    counters = CurrentUsage(period_start=start.date(), period_end=end.date(), api_calls_used=calls, tokens_used=tokens,
                            api_calls_limit=plan.monthly_call_limit, tokens_limit=plan.monthly_token_limit)
    if overview_rate is None:
        return counters
    week = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=6)
    rows = await reports.daily_usage(session, tenant_id, min(start, week), end)
    days = {row["day"]: DailyUsage.model_validate(row) for row in rows}
    month = [value for day, value in days.items() if day >= start.date()]
    last_seven = [week.date() + timedelta(days=i) for i in range(7)]
    return UsageOverview(**counters.model_dump(), rate_limit_per_minute=overview_rate, month_days=sorted(month, key=lambda d: d.day),
                         input_tokens=sum(d.input_tokens for d in month), output_tokens=sum(d.output_tokens for d in month),
                         last_seven_days=[days.get(day) or DailyUsage(day=day) for day in last_seven])


def _position(cursor: str) -> tuple[datetime, UUID]:
    try:
        raw = base64.b64decode(cursor + "=" * (-len(cursor) % 4), altchars=b"-_", validate=True).decode("ascii")
        stamp, key = raw.split(",")
        at = datetime.fromisoformat(stamp)
        if at.tzinfo is None:
            raise ValueError
        return at, UUID(key)
    except (ValueError, binascii.Error):
        raise AppError(422, VALIDATION_ERROR, "Invalid history cursor") from None


async def history(session: AsyncSession, tenant_id: UUID, limit: int, cursor: str | None,
                  start: datetime | None, end: datetime | None, audit: bool = False, prefix: str = '', status: str | None = None) -> HistoryPage:
    if start is not None and end is not None and start >= end:
        raise AppError(422, VALIDATION_ERROR, "History start must be before end")
    after = _position(cursor) if cursor is not None else None
    conditions = reports.history_filter(tenant_id, start, end, prefix)
    if audit:
        await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    rows = await reports.history(session, conditions, limit + 1, after, status)
    next_cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        boundary = f"{last['requested_at'].isoformat()},{last['id']}"
        next_cursor = base64.urlsafe_b64encode(boundary.encode("ascii")).rstrip(b"=").decode("ascii")
    if audit:
        return AuditPage(items=[AuditEntry.model_validate(row) for row in rows[:limit]], next_cursor=next_cursor,
                         counts=await reports.history_counts(session, conditions))
    return HistoryPage(items=[LedgerEntry.model_validate(row) for row in rows[:limit]], next_cursor=next_cursor)


async def invoices(session: AsyncSession, tenant_id: UUID) -> list[StatementInfo]:
    # A concurrent webhook must not add a receipt between these three projections.
    await tenants.lock(session, tenant_id, shared=True)
    statements = {row['id']: StatementInfo.model_validate(row) for row in await reports.statements(session, tenant_id)}
    for row in await reports.receipts(session, tenant_id):
        statements[row.invoice_id].receipts.append(ReceiptInfo.model_validate(row))
    for row in await reports.payments(session, tenant_id):
        statements[row.invoice_id].payments.append(PaymentInfo.model_validate(row))
    return list(statements.values())


async def summary(session: AsyncSession, tenant_id: UUID) -> BillingSummary:
    start, end = month_bounds(utcnow())
    await tenants.lock(session, tenant_id, shared=True)
    sub, plan = await subscriptions.current(session, tenant_id)
    selected = await billing.period_plan(session, tenant_id, start, end)
    return BillingSummary(plan=plan.code, statement_plan=selected[2] if selected else plan.code,
                          status=sub.status, period_start=start.date(), period_end=end.date(),
                          base_fee_micro_usd=selected[1] if selected else 0,
                          usage_cost_micro_usd=await usage.cost_sum(session, tenant_id, start, end))
