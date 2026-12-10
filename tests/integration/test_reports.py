from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import update

from app.models import Subscription
from app.services import billing, metering, reporting

pytestmark = pytest.mark.integration


async def test_tenant_reports_pagination_and_billing_restrictions(tenant_client, account, live_app, sync_engine, monkeypatch):
    at = datetime(2028, 6, 2, tzinfo=UTC)
    monkeypatch.setattr(metering, "utcnow", lambda: at)
    monkeypatch.setattr(reporting, "utcnow", lambda: at)
    first = {"X-API-Key": account["api_key"]}
    other = (await tenant_client.post("/tenants", json={"name": "Other", "email": f"{uuid4()}@example.com"})).json()
    second = {"X-API-Key": other["api_key"]}
    assert (await tenant_client.get("/usage", headers=first)).json()["api_calls_used"] == 0
    ids = set()
    for headers, idem in [(first, "shared-key"), (second, "shared-key"), (first, "second-key"), (first, "third-key")]:
        result = await tenant_client.post("/v1/usage/simulate", headers={**headers, "Idempotency-Key": idem},
                                         json={"input_tokens": 1, "output_tokens": 0})
        assert result.status_code == 200
        if headers is first:
            ids.add(result.json()["request_id"])
    with sync_engine.begin() as conn:
        conn.execute(update(Subscription).where(Subscription.tenant_id == account["tenant_id"]).values(status="unpaid"))
    summary = (await tenant_client.get("/billing/summary", headers=first)).json()
    assert (summary["usage_cost_micro_usd"], summary["base_fee_micro_usd"], summary["status"]) == (9, 0, "unpaid")
    assert (await tenant_client.get("/usage", headers=first)).json()["tokens_used"] == 3
    assert (await tenant_client.get("/usage", headers=second)).json()["tokens_used"] == 1
    page = (await tenant_client.get("/usage/history", headers=first, params={"limit": 2})).json()
    assert len(page["items"]) == 2
    last = (await tenant_client.get("/usage/history", headers=first, params={"cursor": page["next_cursor"]})).json()
    assert len(last["items"]) == 1 and last["next_cursor"] is None
    assert {r["request_id"] for r in page["items"] + last["items"]} == ids
    audit = (await tenant_client.get('/usage/history', headers=first, params={'audit': 'true', 'prefix': 'shared-'})).json()
    assert audit['counts'] == {'succeeded': 1}
    proof, = audit['items']
    assert proof['tenant_id'] == account['tenant_id'] and proof['api_key_prefix'] == account['api_key'][4:12]
    assert proof['idempotency_key'] == 'shared-key' and proof['input_rate_micro_per_million'] == 2_500_000
    assert (await tenant_client.get('/usage/history?audit=true&status=failed', headers=first)).json()['items'] == []
    for params in ({"from": (at + timedelta(seconds=1)).isoformat()}, {"to": at.isoformat()}):
        assert (await tenant_client.get("/usage/history", headers=first, params=params)).json()["items"] == []
    for params in ({"cursor": "invalid!"}, {"limit": 101}, {"from": "2028-06-01"}, {"from": at.isoformat(), "to": at.isoformat()}):
        assert (await tenant_client.get("/usage/history", headers=first, params=params)).status_code == 422
    await billing.close_previous_period(live_app.state.session_factory, at.replace(month=7))
    invoices = (await tenant_client.get("/billing/invoices", headers=first)).json()
    assert len(invoices) == 1 and invoices[0]["usage_cost_micro_usd"] == 9 and invoices[0]["total_micro_usd"] == 0
    assert (await tenant_client.get("/billing/invoices", headers=second)).json()[0]["usage_cost_micro_usd"] == 3


async def test_overview_utc_buckets_and_monthly_split_are_tenant_scoped(tenant_client, account, live_app, monkeypatch):
    now = datetime(2029, 1, 2, 12, tzinfo=UTC)
    monkeypatch.setattr(reporting, "utcnow", lambda: now)
    auth = {"X-API-Key": account["api_key"]}
    other = (await tenant_client.post("/tenants", json={"name": "Other", "email": f"{uuid4()}@example.com"})).json()
    for headers, stamp, inputs, outputs in [
        (auth, now - timedelta(days=8), 5, 0), (auth, now - timedelta(days=3), 12, 7),
        (auth, now, 120, 380), ({"X-API-Key": other["api_key"]}, now, 999, 99),
    ]:
        monkeypatch.setattr(metering, "utcnow", lambda: stamp)
        response = await tenant_client.post("/v1/usage/simulate", headers={**headers, "Idempotency-Key": str(uuid4())},
                                           json={"input_tokens": inputs, "output_tokens": outputs})
        assert response.status_code == 200
    basic = (await tenant_client.get("/usage", headers=auth)).json()
    assert "last_seven_days" not in basic
    report = (await tenant_client.get("/usage?overview=true", headers=auth)).json()
    assert (report["period_start"], report["period_end"]) == ("2029-01-01", "2029-02-01")
    assert (report["api_calls_used"], report["input_tokens"], report["output_tokens"], report["tokens_used"]) == (1, 120, 380, 500)
    assert report["rate_limit_per_minute"] == live_app.state.settings.rate_limit_per_minute
    days = report["last_seven_days"]
    assert [d["day"] for d in days] == [(now.date() - timedelta(days=i)).isoformat() for i in range(6, -1, -1)]
    assert [d["calls"] for d in days] == [0, 0, 0, 1, 0, 0, 1]
    assert (days[3]["input_tokens"], days[3]["output_tokens"], days[-1]["cost_micro_usd"]) == (12, 7, 4100)
