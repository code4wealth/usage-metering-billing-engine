import asyncio
import hashlib
import hmac
import json
from copy import deepcopy
from datetime import UTC, datetime
from time import time
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.models import Invoice, Payment, ProviderInvoice, WebhookEvent
from app.services import billing

pytestmark = pytest.mark.integration
START = int(datetime(2027, 5, 5, tzinfo=UTC).timestamp())


@pytest.fixture
def deliver(tenant_client, live_app):
    async def send(kind, obj, event_id=None, *, tamper=False, live=False):
        event = {"object": "event", "type": kind, "id": event_id or f"evt_{uuid4().hex}", "created": START,
                 "livemode": live, "data": {"object": obj}}
        raw = json.dumps(event).encode()
        timestamp = str(int(time()))
        digest = hmac.new(live_app.state.settings.stripe_webhook_secret.encode(), timestamp.encode() + b"." + raw,
                          hashlib.sha256).hexdigest()
        return await tenant_client.post("/webhooks/stripe", content=raw + (b" " if tamper else b""),
                    headers={"Stripe-Signature": f"t={timestamp},v1={digest}", "Content-Type": "application/json"})
    return send


@pytest.fixture
async def sub(account, tenant_client, live_app):
    headers = {"X-API-Key": account["api_key"]}
    free = (await tenant_client.get("/subscriptions/current", headers=headers)).json()["id"]
    snapshot = {"id": f"sub_{uuid4().hex}", "customer": f"cus_{uuid4().hex}", "status": "active",
                "metadata": {"tenant_id": account["tenant_id"], "free_subscription_id": free}, "start_date": START,
                "items": {"data": [{"price": {"id": live_app.state.settings.stripe_pro_price_id},
                    "current_period_start": START, "current_period_end": START + 31 * 86400}]}}
    live_app.state.stripe.subscription = AsyncMock(return_value=snapshot)
    return snapshot


def invoice(sub: dict, price: str, *, paid=True):
    return {"id": f"in_{uuid4().hex}", "customer": sub["customer"], "currency": "usd",
            "parent": {"subscription_details": {"subscription": sub["id"]}}, "period_start": START - 31 * 86400,
            "lines": {"data": [{"pricing": {"price_details": {"price": price}}, "period": {"start": START}}]},
            "amount_due": 4900, "amount_paid": 4900 if paid else 0, "status_transitions": {"paid_at": START},
            "payments": {"has_more": False, "data": [{"id": f"inpay_{uuid4().hex}", "status": "paid", "amount_paid": 4900,
                "payment": {"payment_intent": f"pi_{uuid4().hex}"}}]}}


async def test_signatures_unknown_events_and_test_mode(deliver, tenant_client, sync_engine):
    event_id = f"evt_{uuid4().hex}"
    invalid = await deliver("not.handled", {}, event_id, tamper=True)
    assert invalid.status_code == 400 and invalid.json()["error"]["code"] == "invalid_signature"
    assert (await tenant_client.post("/webhooks/stripe", content=b"{}")).status_code == 400
    with sync_engine.connect() as conn:
        assert conn.scalar(select(WebhookEvent.id).where(WebhookEvent.event_id == event_id)) is None
    assert (await deliver("not.handled", {}, event_id)).status_code == 200
    assert (await deliver("customer.subscription.updated", {"id": "sub_not_fetched"}, live=True)).status_code == 200
    with sync_engine.connect() as conn:
        assert conn.scalar(select(WebhookEvent.status).where(WebhookEvent.event_id == event_id)) == "ignored"


async def test_invoice_first_retries_dedupe_and_payment_recovery(sub, account, live_app, tenant_client, sync_engine, deliver, monkeypatch):
    headers = {"X-API-Key": account["api_key"]}
    charge = invoice(sub, live_app.state.settings.stripe_pro_price_id)
    event_id = f"evt_{uuid4().hex}"
    with monkeypatch.context() as patch:
        patch.setattr(billing, "mirror_receipt", AsyncMock(side_effect=RuntimeError("temporary")))
        assert (await deliver("invoice.paid", charge, event_id)).status_code == 500
    with sync_engine.connect() as conn:
        assert conn.scalar(select(WebhookEvent.status).where(WebhookEvent.event_id == event_id)) == "failed"
    assert (await tenant_client.get("/subscriptions/current", headers=headers)).json()["plan"] == "free"
    result = await asyncio.gather(*(deliver("invoice.paid", charge, event_id) for _ in range(2)))
    assert all(r.status_code == 200 for r in result)
    # Another event ID for the very same invoice also cannot duplicate payment.
    assert (await deliver("invoice.paid", charge)).status_code == 200
    with sync_engine.connect() as conn:
        row = conn.execute(select(Invoice).where(Invoice.tenant_id == account["tenant_id"])).mappings().one()
        assert row["status"] == "paid" and row["period_start"].month == 5 and row["total_micro_usd"] == 49_000_000
        assert conn.execute(select(Payment.amount_micro_usd).where(Payment.invoice_id == row["id"])).all() == [(49_000_000,)]
    sub["status"] = "past_due"
    next_charge = invoice(sub, live_app.state.settings.stripe_pro_price_id, paid=False)
    assert (await deliver("invoice.payment_failed", next_charge)).status_code == 200
    assert (await tenant_client.get("/subscriptions/current", headers=headers)).json()["status"] == "past_due"
    # A stale invoice failure must not reverse an already paid receipt.
    sub["status"] = "active"
    assert (await deliver("invoice.payment_failed", charge)).status_code == 200
    assert (await tenant_client.get("/subscriptions/current", headers=headers)).json()["status"] == "active"
    with sync_engine.connect() as conn:
        assert conn.scalar(select(ProviderInvoice.status).where(ProviderInvoice.stripe_invoice_id == charge["id"])) == "paid"
        assert conn.scalar(select(Invoice.status).where(Invoice.tenant_id == account["tenant_id"])) == "past_due"
    next_charge["amount_paid"] = next_charge["amount_due"]
    assert (await deliver("invoice.paid", next_charge)).status_code == 200
    statements = (await tenant_client.get("/billing/invoices", headers=headers)).json()
    assert statements[0]["status"] == "paid" and len(statements[0]["payments"]) == 2


async def test_cancellation_rejoin_and_single_monthly_fee(sub, account, tenant_client, live_app, sync_engine, deliver):
    headers = {"X-API-Key": account["api_key"]}
    price = live_app.state.settings.stripe_pro_price_id
    checkout = {"id": "cs_test_example", "mode": "subscription", "subscription": sub["id"],
                "customer": sub["customer"], "client_reference_id": account["tenant_id"]}
    assert (await deliver("checkout.session.completed", checkout)).status_code == 200
    assert (await deliver("invoice.paid", invoice(sub, price))).status_code == 200
    deleted = {**sub, "status": "canceled", "ended_at": START + 86400}
    assert (await deliver("customer.subscription.deleted", deleted)).status_code == 200
    assert (await deliver("customer.subscription.updated", sub)).status_code == 200
    free = (await tenant_client.get("/subscriptions/current", headers=headers)).json()
    assert free["plan"] == "free"
    sub["id"] = f"sub_{uuid4().hex}"
    sub["metadata"]["free_subscription_id"] = free["id"]
    sub["start_date"] += 2 * 86400
    assert (await deliver("invoice.paid", invoice(sub, price))).status_code == 200
    with sync_engine.connect() as conn:
        row = conn.execute(select(Invoice).where(Invoice.tenant_id == account["tenant_id"])).mappings().one()
        assert row["total_micro_usd"] == 49_000_000
        payments = conn.scalars(select(Payment.amount_micro_usd).where(Payment.invoice_id == row["id"])).all()
        assert payments == [49_000_000, 49_000_000]
    statements = (await tenant_client.get("/billing/invoices", headers=headers)).json()
    assert len(statements) == 1 and len(statements[0]["receipts"]) == len(statements[0]["payments"]) == 2


async def test_racing_live_snapshots_refetch_after_a_local_commit(sub, account, live_app, tenant_client, deliver):
    assert (await deliver("customer.subscription.updated", sub)).status_code == 200
    read, release = asyncio.Event(), asyncio.Event()
    calls = 0
    async def fetch(stripe_id):
        nonlocal calls
        calls += 1
        earlier = deepcopy(sub)
        if calls == 1:
            read.set()
            await release.wait()
        return earlier
    live_app.state.stripe.subscription = fetch
    old = asyncio.create_task(deliver("customer.subscription.updated", sub))
    try:
        await asyncio.wait_for(read.wait(), 10)
        sub["status"] = "unpaid"
        assert (await deliver("customer.subscription.updated", sub)).status_code == 200
    finally:
        release.set()
    assert (await old).status_code == 200 and calls == 3
    state = (await tenant_client.get("/subscriptions/current", headers={"X-API-Key": account["api_key"]})).json()
    assert state["status"] == "unpaid"


async def test_partial_and_shared_payments_match_provider_amounts(deliver, sub, live_app, account, tenant_client):
    price = live_app.state.settings.stripe_pro_price_id
    first = invoice(sub, price)
    part = first["payments"]["data"][0]
    first["amount_paid"] = part["amount_paid"] = 1200
    for _ in range(2):
        assert (await deliver("invoice.payment_failed", first)).status_code == 200
    first["amount_paid"] = 4900
    first["payments"]["data"].append({"id": "inpay_remainder", "amount_paid": 3700, "status": "paid",
        "payment": {"type": "payment_record", "payment_record": "pyr_test"}})
    assert (await deliver("invoice.paid", first)).status_code == 200
    other = invoice(sub, price)
    other.update(amount_due=700, amount_paid=700)
    other["payments"]["data"][0].update(amount_paid=700, payment=part["payment"])
    assert (await deliver("invoice.paid", other)).status_code == 200
    credit = invoice(sub, price)
    credit["payments"]["data"] = []
    assert (await deliver("invoice.paid", credit)).status_code == 200
    headers = {"X-API-Key": account["api_key"]}
    statement, = (await tenant_client.get("/billing/invoices", headers=headers)).json()
    assert statement["total_micro_usd"] == 49_000_000 and len(statement["receipts"]) == 3
    assert sorted(p["amount_micro_usd"] for p in statement["payments"]) == [7_000_000, 12_000_000, 37_000_000]


async def test_older_invoice_fetches_actual_allocations_and_reconciles_later_payments(
    deliver, sub, live_app, account, tenant_client
):
    gateway = live_app.state.stripe
    legacy = invoice(sub, gateway.settings.stripe_pro_price_id)
    part = legacy.pop("payments")["data"][0]
    legacy["payment_intent"] = part["payment"]["payment_intent"]
    legacy["subscription"] = legacy.pop("parent")["subscription_details"]["subscription"]
    # The older event reports $49 paid on the invoice; only $9 is attributed to this payment.
    part["amount_paid"] = 900
    gateway.paid_parts = AsyncMock(return_value=[part])
    assert (await deliver("invoice.paid", legacy)).status_code == 200
    gateway.paid_parts.assert_awaited_once_with(legacy["id"])
    headers = {"X-API-Key": account["api_key"]}
    statement, = (await tenant_client.get("/billing/invoices", headers=headers)).json()
    assert statement["receipts"][0]["amount_paid_micro_usd"] == 49_000_000
    assert [p["amount_micro_usd"] for p in statement["payments"]] == [9_000_000]

    # A later snapshot of the same settled invoice identifies a second actual allocation.
    other = {"id": "inpay_later", "status": "paid", "amount_paid": 4000,
             "payment": {"type": "payment_record", "payment_record": "pyr_later"}}
    gateway.paid_parts.return_value = [part, other]
    for _ in range(2):
        assert (await deliver("invoice.paid", legacy)).status_code == 200
    statement, = (await tenant_client.get("/billing/invoices", headers=headers)).json()
    assert len(statement["receipts"]) == 1 and statement["status"] == "paid"
    assert sorted(p["amount_micro_usd"] for p in statement["payments"]) == [9_000_000, 40_000_000]
