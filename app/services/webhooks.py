"""Verify raw bytes, persist the event, then apply the latest authoritative state."""

import logging
from uuid import UUID

import stripe
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import INTERNAL_ERROR, INVALID_SIGNATURE, AppError
from app.db.base import utcnow
from app.repositories import subscriptions, tenants
from app.repositories import webhooks as inbox
from app.services import billing
from app.services.stripe_events import Entitlement, invoice_receipt, object_id, subscription_id
from app.services.stripe_gateway import StripeGateway
from app.utils.time import month_bounds

logger = logging.getLogger(__name__)
FINISHED = {"processed", "ignored"}


def verify(raw: bytes, signature: str | None, secret: str) -> dict:
    try:
        event = stripe.Webhook.construct_event(raw, signature, secret).to_dict(for_json=True)
        if event.get("object") != "event" or not event.get("id") or not isinstance(event.get("type"), str):
            raise ValueError("Expected a Stripe event")
        return event
    except (ValueError, TypeError, AttributeError, stripe.SignatureVerificationError):
        raise AppError(400, INVALID_SIGNATURE, "Invalid Stripe webhook") from None


async def _sync(session: AsyncSession, tenant_id: UUID, snapshot: Entitlement) -> bool:
    known = await subscriptions.by_provider(session, tenant_id, snapshot.stripe_id)
    if known is not None and known.status == "canceled":
        return True  # Its historical receipts may still need to be recorded.
    values = dict(status=snapshot.status, current_period_start=snapshot.period_start,
                  current_period_end=snapshot.period_end, ended_at=snapshot.end)
    if known is None:
        current, plan = await subscriptions.current(session, tenant_id)
        if plan.code != "free" or current.id != snapshot.free_id:
            return False  # A different Checkout enrollment, never take over its subscription.
        await subscriptions.transition(session, tenant_id, current.id, status="canceled", ended_at=snapshot.start)
        await subscriptions.add_pro(session, tenant_id, snapshot.stripe_id, snapshot.start, **values)
    else:
        await subscriptions.transition(session, tenant_id, known.id, started_at=snapshot.start, **values)
    if snapshot.status == "canceled":
        if snapshot.end is None:
            raise ValueError("Canceled subscription has no end time")
        start, end = month_bounds(snapshot.end)
        await tenants.add_free_subscription(session, tenant_id, start, end, snapshot.end)
    return True


async def _apply(session: AsyncSession, event: dict, gateway: StripeGateway) -> None:
    kind, obj = event["type"], event["data"]["object"]
    stripe_id = subscription_id(kind, obj) if event.get("livemode") is False else None
    if not stripe_id:
        async with session.begin():
            row = await inbox.get(session, event["id"], lock=True)
            row.status, row.processed_at = "ignored", utcnow()
        return

    for _ in range(4):
        async with session.begin():
            before = await inbox.binding(session, stripe_id)
        # No transaction (or DB lock) crosses the Stripe boundary.
        remote = obj if kind == "customer.subscription.deleted" else await gateway.subscription(stripe_id)
        snapshot = Entitlement.from_snapshot(remote, gateway.settings.stripe_pro_price_id)
        tenant_id = before[0] if before else (snapshot.tenant_id if snapshot else None)
        receipt = await invoice_receipt(kind, obj, event["created"], gateway) if snapshot and tenant_id else None
        async with session.begin():
            row = await inbox.get(session, event["id"], lock=True)
            if row.status in FINISHED:
                return
            result = "ignored"
            if snapshot and tenant_id:
                tenant = await tenants.lock(session, tenant_id)
                if await inbox.binding(session, stripe_id) != before:
                    continue  # Another worker committed while our network read was in flight.
                if (snapshot.stripe_id != stripe_id or snapshot.tenant_id not in (None, tenant_id)
                        or tenant.stripe_customer_id not in (None, snapshot.customer)
                        or object_id(obj.get("customer")) != snapshot.customer
                        or kind == "checkout.session.completed" and obj.get("client_reference_id") != str(tenant_id)):
                    raise ValueError("Stripe event does not match its tenant binding")
                if await _sync(session, tenant_id, snapshot):
                    tenant.stripe_customer_id = snapshot.customer
                    if receipt is not None:
                        await billing.mirror_receipt(session, tenant_id, receipt)
                    result = "processed"
            row.status, row.processed_at = result, utcnow()
            return
    raise RuntimeError("Subscription changed during reconciliation; retry delivery")


async def handle(session: AsyncSession, gateway: StripeGateway, raw: bytes, signature: str | None) -> None:
    event = verify(raw, signature, gateway.settings.stripe_webhook_secret)
    async with session.begin():
        row = await inbox.receive(session, event)
        if row.status in FINISHED:
            return
        event = row.payload
    try:
        await _apply(session, event, gateway)
    except Exception as exc:
        async with session.begin():
            await inbox.mark_failed(session, event["id"])
        logger.error("Stripe event processing failed", extra={"error": type(exc).__name__})
        raise AppError(500, INTERNAL_ERROR, "Stripe event processing failed") from None
