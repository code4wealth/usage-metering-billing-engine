from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from sqlalchemy import select, update

from app.models import Plan, Subscription

pytestmark = pytest.mark.integration


async def test_checkout_uses_server_price_and_does_not_grant_pro(tenant_client, account, live_app, sync_engine):
    headers = {"X-API-Key": account["api_key"]}
    plans = (await tenant_client.get("/plans")).json()
    assert [(p["code"], p["base_price_micro_usd"]) for p in plans] == [("free", 0), ("pro", 49_000_000)]
    current = (await tenant_client.get("/subscriptions/current", headers=headers)).json()
    assert (current["plan"], current["status"]) == ("free", "active")
    sessions = Mock()
    sessions.create.return_value = SimpleNamespace(url="https://checkout.example.test/session")
    live_app.state.stripe.client = SimpleNamespace(v1=SimpleNamespace(checkout=SimpleNamespace(sessions=sessions)))
    for _ in range(2):
        result = await tenant_client.post("/subscriptions", json={"plan": "pro"}, headers=headers)
        assert result.status_code == 201 and result.json() == {"checkout_url": sessions.create.return_value.url}
    assert sessions.create.call_args_list[0] == sessions.create.call_args_list[1]
    params, = sessions.create.call_args.args
    assert params["line_items"] == [{"price": live_app.state.settings.stripe_pro_price_id, "quantity": 1}]
    assert params["subscription_data"]["metadata"]["tenant_id"] == account["tenant_id"]
    assert sessions.create.call_args.kwargs["options"]["idempotency_key"] == f"checkout:{current['id']}"
    assert (await tenant_client.get("/subscriptions/current", headers=headers)).json() == current
    assert (await tenant_client.post("/subscriptions", json={"success_url": "https://elsewhere.test"}, headers=headers)).status_code == 422
    with sync_engine.begin() as conn:
        conn.execute(update(Subscription).where(Subscription.tenant_id == account["tenant_id"]).values(
            plan_id=select(Plan.id).where(Plan.code == "pro").scalar_subquery()))
    assert (await tenant_client.post("/subscriptions", headers=headers)).status_code == 409
