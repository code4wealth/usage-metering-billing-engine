"""UTC monthly statements and their independent Stripe receipts."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.base import utcnow
from app.models import Invoice, ProviderInvoice
from app.repositories import billing, idempotency, tenants, usage
from app.utils.time import month_bounds


async def monthly_statement(session: AsyncSession, tenant_id: UUID, at: datetime) -> Invoice | None:
    """Caller holds the tenant write lock: consistent with meter commits and other closes."""
    start, end = month_bounds(at)
    selected = await billing.period_plan(session, tenant_id, start, end)
    if selected is None:
        return None
    subscription_id, fee, _ = selected
    cost = await usage.cost_sum(session, tenant_id, start, end)
    return await billing.statement(session, tenant_id, subscription_id, start.date(), end.date(), fee, cost)


async def close_previous_period(factory: async_sessionmaker[AsyncSession], at: datetime | None = None) -> None:
    this_month, _ = month_bounds(at or utcnow())
    start, end = month_bounds(this_month - timedelta(days=1))
    async with factory() as session:
        tenant_ids = await billing.period_tenants(session, start, end)
    for tenant_id in tenant_ids:
        async with factory.begin() as session:
            await tenants.lock(session, tenant_id)
            await monthly_statement(session, tenant_id, start)


async def purge_expired(factory: async_sessionmaker[AsyncSession]) -> None:
    async with factory.begin() as session:
        await idempotency.purge(session, utcnow())


@dataclass(frozen=True)
class PaidPart:
    ref: str
    amount: int
    at: datetime
    intent: str | None


@dataclass(frozen=True)
class Receipt:
    period: datetime
    stripe_id: str
    due: int
    paid: int
    settled: bool
    payments: list[PaidPart]


async def mirror_receipt(session: AsyncSession, tenant_id: UUID, receipt: Receipt) -> None:
    invoice = await monthly_statement(session, tenant_id, receipt.period)
    if invoice is None:
        raise ValueError("Receipt has no matching entitlement period")
    row = await billing.receipt(session, tenant_id, invoice.id, receipt.stripe_id)
    if row is None:
        row = ProviderInvoice(invoice_id=invoice.id, stripe_invoice_id=receipt.stripe_id)
        session.add(row)
    if row.status == "paid":
        # Don't reverse settlement or rewrite the original imported payment history.
        if not receipt.settled or invoice.stripe_invoice_id == receipt.stripe_id:
            return
    else:
        row.status = "paid" if receipt.settled else "past_due"
        row.amount_due_micro_usd = receipt.due
    row.amount_paid_micro_usd = max(row.amount_paid_micro_usd or 0, receipt.paid)
    await session.flush()
    for part in receipt.payments:
        await billing.record_payment(session, tenant_id, row, part.ref, part.intent, part.amount, part.at)
    statuses = await billing.receipt_statuses(session, tenant_id, invoice.id)
    invoice.status = "past_due" if "past_due" in statuses else "paid"
