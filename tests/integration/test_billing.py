import asyncio
from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select, update

from app.models import IdempotencyRecord, Invoice, Plan, Subscription
from app.services import billing, metering
from scripts.seed_plans import seed

pytestmark = pytest.mark.integration


async def test_close_uses_entitlement_history_and_sums_ledger_once(live_app, account, sync_engine, tenant_client, monkeypatch):
    start = datetime(2028, 1, 10, tzinfo=UTC)
    renewal = datetime(2028, 2, 10, tzinfo=UTC)
    at = datetime(2028, 2, 1, tzinfo=UTC)
    with sync_engine.begin() as conn:
        pro_id = conn.scalar(select(Plan.id).where(Plan.code == "pro"))
        conn.execute(update(Subscription).where(Subscription.tenant_id == account["tenant_id"]).values(
            plan_id=pro_id, started_at=start, current_period_start=renewal, current_period_end=renewal.replace(month=3)))
    monkeypatch.setattr(metering, "utcnow", lambda: start)
    headers = {"X-API-Key": account["api_key"], "Idempotency-Key": "close-before"}
    async def meter():
        return await tenant_client.post("/v1/usage/simulate", headers=headers, json={"input_tokens": 1, "output_tokens": 0})
    assert (await meter()).status_code == 200
    jobs = live_app.state.scheduler.get_jobs()
    assert {j.id for j in jobs} == {"close_period", "purge_idempotency"}
    assert all(j.coalesce and j.max_instances == 1 and j.misfire_grace_time == 3600 for j in jobs)
    assert {j.id: j.trigger.get_next_fire_time(None, at) for j in jobs} == {
        "close_period": at.replace(second=5), "purge_idempotency": at.replace(hour=3)}
    await asyncio.gather(*(billing.close_previous_period(live_app.state.session_factory, at) for _ in range(2)))
    # A request that started in the closed month may commit just after the close.
    headers["Idempotency-Key"] = "close-after"
    assert (await meter()).status_code == 200
    with sync_engine.begin() as conn:
        conn.execute(update(Plan).where(Plan.id == pro_id).values(base_price_micro_usd=50_000_000))
    await billing.close_previous_period(live_app.state.session_factory, at)
    with sync_engine.connect() as conn:
        row = conn.execute(select(Invoice).where(Invoice.tenant_id == account["tenant_id"])).mappings().one()
        assert row["usage_cost_micro_usd"] == 6
        assert row["total_micro_usd"] == row["base_fee_micro_usd"] == 49_000_000
        assert row["period_start"] == start.date().replace(day=1) and row["period_end"] == at.date()
    monkeypatch.setattr(billing, "utcnow", lambda: at)
    await billing.purge_expired(live_app.state.session_factory)
    with sync_engine.connect() as conn:
        assert conn.scalar(select(func.count()).select_from(IdempotencyRecord)
                           .where(IdempotencyRecord.tenant_id == account["tenant_id"])) == 0


async def test_compose_seed_preserves_existing_plan(live_app, sync_engine):
    with sync_engine.begin() as conn:
        conn.execute(update(Plan).where(Plan.code == "pro").values(base_price_micro_usd=20_000_000))
    with pytest.raises(ValueError, match="Stored plan differs"):
        await seed(live_app.state.settings, preserve_existing=True)
    with sync_engine.connect() as conn:
        assert conn.scalar(select(Plan.base_price_micro_usd).where(Plan.code == "pro")) == 20_000_000
