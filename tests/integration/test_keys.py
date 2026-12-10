from uuid import uuid4

import pytest

pytestmark = pytest.mark.integration


async def test_key_lifecycle_and_isolation(tenant_client, account):
    headers = {"X-API-Key": account["api_key"]}
    new = await tenant_client.post("/api-keys", headers=headers, json={"label": " Meter "})
    assert new.status_code == 201 and new.headers["Cache-Control"] == "no-store"
    issued = new.json()
    keys = (await tenant_client.get("/api-keys", headers=headers)).json()
    assert len(keys) == 2
    assert all(set(key) == {"id", "prefix", "label", "status"} for key in keys)
    assert {**issued, "api_key": None} == {**next(key for key in keys if key["id"] == issued["id"]), "api_key": None}
    detailed = (await tenant_client.get('/api-keys?details=true', headers=headers)).json()
    unused = next(key for key in detailed if key['id'] == issued['id'])
    assert unused['created_at'] and unused['last_used_at'] is None and unused['revoked_at'] is None
    assert 'api_key' not in unused and 'key_hash' not in unused
    other = await tenant_client.post("/tenants", json={"name":"Other", "email":f"{uuid4()}@example.com"})
    path = f"/api-keys/{issued['id']}"
    assert (await tenant_client.delete(path, headers={"X-API-Key": other.json()["api_key"]})).status_code == 404
    extra = {"X-API-Key": issued["api_key"]}
    assert (await tenant_client.get("/tenants/me", headers=extra)).status_code == 200
    assert (await tenant_client.delete(path, headers=headers)).status_code == 204
    assert (await tenant_client.delete(path, headers=headers)).status_code == 204
    assert (await tenant_client.get("/tenants/me", headers=extra)).status_code == 401


async def test_rate_limit_is_per_verified_key(tenant_client, account, live_app):
    original = {"X-API-Key": account["api_key"]}
    second = (await tenant_client.post("/api-keys", headers=original)).json()["api_key"]
    live_app.state.settings = live_app.state.settings.model_copy(update={"rate_limit_per_minute": 1})
    blocked = await tenant_client.get("/tenants/me", headers=original)
    assert blocked.status_code == 429 and blocked.json()["error"]["code"] == "rate_limited"
    assert (await tenant_client.get("/tenants/me", headers={"X-API-Key": second})).status_code == 200
    assert (await tenant_client.get("/health/ready")).status_code == 200
