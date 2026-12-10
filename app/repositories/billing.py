from collections.abc import Sequence
from datetime import date, datetime
from uuid import UUID

from sqlalchemy import or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.models import Invoice, Payment, Plan, ProviderInvoice, Subscription


def _overlap(start: datetime, end: datetime) -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    return (Subscription.started_at < end, or_(Subscription.ended_at.is_(None),
            (Subscription.ended_at > start) & (Subscription.ended_at > Subscription.started_at)))


async def period_tenants(session: AsyncSession, start: datetime, end: datetime) -> Sequence[UUID]:
    return (await session.scalars(select(Subscription.tenant_id).where(*_overlap(start, end)).distinct())).all()


async def period_plan(session: AsyncSession, tenant_id: UUID, start: datetime, end: datetime) -> tuple[UUID, int, str] | None:
    # A month with several Pro enrollments still has one flat fee (D-22).
    return (await session.execute(select(Subscription.id, Plan.base_price_micro_usd, Plan.code)
            .join(Plan, Plan.id == Subscription.plan_id).where(Subscription.tenant_id == tenant_id, *_overlap(start, end))
            .order_by((Plan.code == "pro").desc(), Subscription.started_at.desc(), Subscription.id).limit(1))).tuples().one_or_none()


async def statement(session: AsyncSession, tenant_id: UUID, subscription_id: UUID, start: date, end: date,
                    fee: int, cost: int) -> Invoice:
    scope = (Invoice.tenant_id == tenant_id, Invoice.period_start == start)
    await session.execute(insert(Invoice).values(tenant_id=tenant_id, subscription_id=subscription_id,
            period_start=start, period_end=end, base_fee_micro_usd=fee, total_micro_usd=fee, usage_cost_micro_usd=cost,
            status="draft").on_conflict_do_nothing(index_elements=[Invoice.tenant_id, Invoice.period_start]))
    invoice = (await session.scalars(select(Invoice).where(*scope))).one()
    if not invoice.legacy_total:
        invoice.usage_cost_micro_usd = cost
        # Re-running a close after a plan is reseeded must not reprice a statement.
        # A Free statement can still acquire its first Pro entitlement later.
        if subscription_id != invoice.subscription_id:
            prior_plan = await session.scalar(select(Plan.code).join(Subscription).where(
                Subscription.tenant_id == tenant_id, Subscription.id == invoice.subscription_id))
            if prior_plan == "free":
                invoice.subscription_id = subscription_id
                invoice.base_fee_micro_usd = invoice.total_micro_usd = fee
    return invoice


async def accrue_if_invoiced(session: AsyncSession, tenant_id: UUID, period: date, cost: int) -> None:
    await session.execute(update(Invoice).where(Invoice.tenant_id == tenant_id, Invoice.period_start == period,
        Invoice.legacy_total.is_(False)).values(usage_cost_micro_usd=Invoice.usage_cost_micro_usd + cost))


async def receipt(session: AsyncSession, tenant_id: UUID, invoice_id: UUID, stripe_id: str) -> ProviderInvoice | None:
    return await session.scalar(select(ProviderInvoice).join(Invoice).where(Invoice.tenant_id == tenant_id,
        ProviderInvoice.invoice_id == invoice_id, ProviderInvoice.stripe_invoice_id == stripe_id))


async def receipt_statuses(session: AsyncSession, tenant_id: UUID, invoice_id: UUID) -> set[str]:
    return set(await session.scalars(select(ProviderInvoice.status).join(Invoice).where(
        Invoice.tenant_id == tenant_id, ProviderInvoice.invoice_id == invoice_id)))


async def record_payment(session: AsyncSession, tenant_id: UUID, receipt: ProviderInvoice, ref: str,
                         intent: str | None, amount: int, paid_at: datetime) -> None:
    if intent:
        # Migration 0003 retained intent IDs as the allocation reference on historical rows.
        imported = select(Payment.id).join(Invoice).where(
            Invoice.tenant_id == tenant_id, Payment.provider_invoice_id == receipt.id, Payment.provider_payment_ref == intent,
        )
        if await session.scalar(imported) is not None:
            return
    await session.execute(insert(Payment).values(invoice_id=receipt.invoice_id, provider_invoice_id=receipt.id,
        provider_payment_ref=ref, amount_micro_usd=amount, status="paid", stripe_payment_intent_id=intent,
        paid_at=paid_at).on_conflict_do_nothing(constraint="uq_payments_receipt_ref"))
