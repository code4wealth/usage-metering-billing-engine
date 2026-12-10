"""Normalize signed Stripe events and SDK snapshots, including pre-Basil event shapes."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Self
from uuid import UUID

from app.services.billing import PaidPart, Receipt
from app.services.stripe_gateway import StripeGateway


def object_id(value: dict | str | None) -> str | None:
    return value.get("id") if isinstance(value, dict) else value


def instant(seconds: int) -> datetime:
    return datetime.fromtimestamp(seconds, UTC)


def subscription_id(kind: str, obj: dict) -> str | None:
    if kind == "checkout.session.completed" and obj.get("mode") == "subscription":
        return object_id(obj.get("subscription"))
    if kind in ("customer.subscription.updated", "customer.subscription.deleted"):
        return obj["id"]
    if kind in ("invoice.paid", "invoice.payment_failed"):
        details = (obj.get("parent") or {}).get("subscription_details") or {}
        return object_id(details.get("subscription") or obj.get("subscription"))
    return None


@dataclass(frozen=True)
class Entitlement:
    stripe_id: str
    customer: str
    status: str
    start: datetime
    end: datetime | None
    period_start: datetime
    period_end: datetime
    tenant_id: UUID | None
    free_id: UUID | None

    @classmethod
    def from_snapshot(cls, sub: dict, price: str) -> Self | None:
        item = next((i for i in sub["items"]["data"] if object_id(i.get("price")) == price), None)
        if item is None or sub["status"] in ("incomplete", "incomplete_expired"):
            return None
        if sub["status"] not in ("active", "past_due", "unpaid", "canceled"):
            raise ValueError("Unsupported Stripe subscription status")
        meta = sub.get("metadata") or {}
        start = instant(item.get("current_period_start") or sub["current_period_start"])
        end = instant(item.get("current_period_end") or sub["current_period_end"])
        return cls(sub["id"], object_id(sub["customer"]), sub["status"], instant(sub["start_date"]),
                   instant(sub["ended_at"]) if sub.get("ended_at") else None, start, end,
                   UUID(meta["tenant_id"]) if meta.get("tenant_id") else None,
                   UUID(meta["free_subscription_id"]) if meta.get("free_subscription_id") else None)


async def invoice_receipt(kind: str, obj: dict, created: int, gateway: StripeGateway) -> Receipt | None:
    if kind not in ("invoice.paid", "invoice.payment_failed"):
        return None
    if obj["currency"] != "usd":
        raise ValueError("Expected a USD subscription invoice")
    period = obj["period_start"]
    for line in (obj.get("lines") or {}).get("data", []):
        pricing = (line.get("pricing") or {}).get("price_details") or {}
        if object_id(pricing.get("price") or line.get("price")) == gateway.settings.stripe_pro_price_id:
            period = line["period"]["start"]
            break
    paid = obj["amount_paid"] * 10_000  # Stripe USD minor units are cents.
    parts: list[PaidPart] = []
    if paid:
        # An invoice-level PaymentIntent or charge has no allocation amount.
        # Older events lack the embedded page; use the pinned SDK's invoice payments API.
        page = obj.get("payments")
        allocations = page["data"] if page and not page["has_more"] else await gateway.paid_parts(obj["id"])
        invoice_time = (obj.get("status_transitions") or {}).get("paid_at") or created
        for allocation in allocations:
            if allocation["status"] == "paid":
                paid_at = (allocation.get("status_transitions") or {}).get("paid_at") or invoice_time
                parts.append(PaidPart(
                    ref=allocation["id"], amount=allocation["amount_paid"] * 10_000, at=instant(paid_at),
                    intent=object_id(allocation["payment"].get("payment_intent")),
                ))
    return Receipt(instant(period), obj["id"], obj["amount_due"] * 10_000, paid, kind == "invoice.paid", parts)
