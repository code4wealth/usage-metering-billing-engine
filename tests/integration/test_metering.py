import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, insert, select, update

from app.core.errors import INTERNAL_ERROR, AppError
from app.models import IdempotencyRecord, Subscription, UsageCounter, UsageRecord
from app.services import metering

pytestmark = pytest.mark.integration
NOW = datetime(2028, 2, 29, 12, tzinfo=UTC)


@pytest.fixture
def send(tenant_client, account, monkeypatch):
    monkeypatch.setattr(metering, "utcnow", lambda: NOW)

    async def submit(key, i=120, o=380, request_id=None):
        headers = {"X-API-Key": account["api_key"], "Idempotency-Key": key}
        if request_id:
            headers["X-Request-ID"] = str(request_id)
        return await tenant_client.post("/v1/usage/simulate", headers=headers, json={"input_tokens": i, "output_tokens": o})
    return submit


def count_rows(conn, model, account):
    return conn.scalar(select(func.count()).select_from(model).where(model.tenant_id == UUID(account["tenant_id"])))


async def test_concurrent_replay_and_expiry(send, account, sync_engine, monkeypatch):
    first, retry = await asyncio.gather(send("same-key"), send("same-key"))
    assert first.status_code == retry.status_code == 200 and first.json() == retry.json()
    assert {first.headers.get("Idempotency-Replayed"), retry.headers.get("Idempotency-Replayed")} == {None, "true"}
    assert first.json()["cost_micro_usd"] == 4100 and first.json()["total_tokens"] == 500
    assert first.json()["usage"] == {"api_calls_used": 1, "api_calls_limit": 1000, "tokens_used": 500, "tokens_limit": 100000}
    mismatch = await send("same-key", 1, 0)
    assert mismatch.status_code == 422 and mismatch.json()["error"]["code"] == "idempotency_key_reuse"
    with sync_engine.connect() as conn:
        assert count_rows(conn, UsageRecord, account) == count_rows(conn, IdempotencyRecord, account) == 1
    monkeypatch.setattr(metering, "utcnow", lambda: NOW + timedelta(days=2))
    late = await send("same-key", 1, 0, request_id=first.json()["request_id"])
    assert late.status_code == 200 and late.json()["request_id"] != first.json()["request_id"]
    assert late.json()["usage"]["tokens_used"] == 1
    with sync_engine.connect() as conn:
        assert count_rows(conn, UsageRecord, account) == 2
        assert count_rows(conn, IdempotencyRecord, account) == 1


async def test_atomic_call_gate_under_contention(send, account, sync_engine):
    with sync_engine.begin() as conn:
        conn.execute(insert(UsageCounter).values(tenant_id=account["tenant_id"], period_start=NOW.date().replace(day=1),
                                                api_calls_used=997, tokens_used=0))
    responses = await asyncio.gather(*(send(str(uuid4()), 1, 0) for _ in range(10)))
    assert sum(r.status_code == 200 for r in responses) == 3
    for response in [r for r in responses if r.status_code != 200]:
        assert response.status_code == 429 and response.json()["error"]["code"] == "quota_calls_exceeded"
        assert response.headers["Retry-After"] == "43200"
    with sync_engine.connect() as conn:
        assert count_rows(conn, UsageRecord, account) == count_rows(conn, IdempotencyRecord, account) == 3
        assert conn.execute(select(UsageCounter.api_calls_used, UsageCounter.tokens_used)
                            .where(UsageCounter.tenant_id == account["tenant_id"])).one() == (1000, 3)


async def test_tokens_rollover_and_rejected_key_retry(send, monkeypatch, sync_engine, account):
    at = datetime(2026, 12, 31, 23, 59, 30, tzinfo=UTC)
    monkeypatch.setattr(metering, "utcnow", lambda: at)
    assert (await send("fill-limit", 100000, 0)).status_code == 200
    denied = await send("new-month", 1, 0)
    assert denied.status_code == 429 and denied.headers["Retry-After"] == "30"
    assert denied.json()["error"]["code"] == "quota_tokens_exceeded"
    with sync_engine.connect() as conn:
        assert count_rows(conn, IdempotencyRecord, account) == 1
    at += timedelta(seconds=30)
    accepted = await send("new-month", 1, 0)
    assert accepted.status_code == 200 and accepted.json()["usage"]["api_calls_used"] == 1


async def test_failed_write_rolls_back_quota_ledger_and_claim(send, monkeypatch, account, sync_engine):
    async def fail(*args):
        raise AppError(500, INTERNAL_ERROR, "Internal server error")
    with monkeypatch.context() as patch:
        patch.setattr(metering.idempotency, "complete", fail)
        assert (await send("rollback-key")).status_code == 500
    with sync_engine.connect() as conn:
        assert all(count_rows(conn, model, account) == 0 for model in (UsageCounter, UsageRecord, IdempotencyRecord))
    assert (await send("rollback-key")).status_code == 200


@pytest.mark.parametrize("status", ["past_due", "unpaid"])
async def test_billing_gate_only_applies_to_metered_calls(send, account, status, sync_engine, tenant_client):
    with sync_engine.begin() as conn:
        conn.execute(update(Subscription).where(Subscription.tenant_id == account["tenant_id"]).values(status=status))
    denied = await send("test-gate")
    assert denied.status_code == 402 and denied.json()["error"]["code"] == f"billing_{status}"
    assert (await tenant_client.get("/subscriptions/current", headers={"X-API-Key": account["api_key"]})).status_code == 200
    # Valid JSON with an invalid token body/missing idempotency header still hits the billing gate first.
    invalid = await tenant_client.post("/v1/usage/simulate", headers={"X-API-Key": account["api_key"]}, json={})
    assert invalid.status_code == 402


async def test_billing_change_between_initial_gate_and_reservation(send, account, sync_engine, monkeypatch):
    original = metering.tenants.lock

    async def after_webhook(session, tenant_id, *, shared=False):
        with sync_engine.begin() as conn:
            conn.execute(update(Subscription).where(Subscription.tenant_id == tenant_id).values(status="unpaid"))
        return await original(session, tenant_id, shared=shared)

    monkeypatch.setattr(metering.tenants, "lock", after_webhook)
    assert (await send("mid-request-change")).status_code == 402
    with sync_engine.connect() as conn:
        assert count_rows(conn, UsageRecord, account) == count_rows(conn, IdempotencyRecord, account) == 0
