"""Tenant lifecycle through the HTTP app and real PostgreSQL (TC001–004, TC015)."""

import asyncio
import hashlib
import re
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
import sqlalchemy as sa
from httpx import AsyncClient

from app.core import security
from app.models import ApiKey, Plan, Subscription, Tenant
from app.services import tenants

pytestmark = pytest.mark.integration


async def _signup(client: AsyncClient, email: str, name: str = "Acme") -> dict[str, str]:
    response = await client.post("/tenants", json={"name": name, "email": email})
    assert response.status_code == 201
    assert response.headers["Cache-Control"] == "no-store"
    return response.json()


def _account_counts(engine: sa.Engine) -> tuple[int, ...]:
    with engine.connect() as conn:
        return tuple(conn.scalar(sa.select(sa.func.count()).select_from(model))
                     for model in (Tenant, Subscription, ApiKey))


async def test_signup_returns_one_key_and_creates_active_free_subscription(
    tenant_client, sync_engine, monkeypatch, capsys, caplog
) -> None:
    monkeypatch.setattr(tenants, "utcnow", lambda: datetime(2028, 2, 29, 23, 59, tzinfo=UTC))
    registration = await _signup(tenant_client, "dev@ACME.example", "  Acme Labs  ")
    assert set(registration) == {"tenant_id", "api_key", "plan", "note"}
    assert registration["plan"] == "free"
    assert registration["note"] == "Store this key now; it will not be shown again."
    tenant_id, key = UUID(registration["tenant_id"]), registration["api_key"]
    assert re.fullmatch(r"ume_[a-z0-9]{8}_[A-Za-z0-9_-]{43}", key)

    headers = {"X-API-Key": key}
    profile = await tenant_client.get("/tenants/me", headers=headers)
    by_id = await tenant_client.get(f"/tenants/{tenant_id}", headers=headers)
    assert profile.status_code == by_id.status_code == 200
    assert by_id.json() == profile.json()
    assert set(profile.json()) == {"tenant_id", "name", "email", "created_at"}
    assert profile.json()["tenant_id"] == str(tenant_id)
    assert profile.json()["name"] == "Acme Labs"
    assert profile.json()["email"] == "dev@acme.example"
    assert datetime.fromisoformat(profile.json()["created_at"]).utcoffset().total_seconds() == 0

    with sync_engine.connect() as conn:
        stored = conn.execute(sa.select(ApiKey).where(ApiKey.tenant_id == tenant_id)).mappings().one()
        assert stored["key_prefix"] == key[4:12]
        assert stored["key_hash"] == hashlib.sha256(key.encode("ascii")).hexdigest()
        assert stored["last_used_at"] is not None
        assert key not in str(stored)
        subscription = conn.execute(
            sa.select(Plan.code, Subscription.status, Subscription.current_period_start,
                      Subscription.current_period_end, Subscription.stripe_subscription_id)
            .join(Plan, Plan.id == Subscription.plan_id).where(Subscription.tenant_id == tenant_id)
        ).one()
        assert subscription == ("free", "active", datetime(2028, 2, 1, tzinfo=UTC),
                                datetime(2028, 3, 1, tzinfo=UTC), None)

    logs = capsys.readouterr().out + caplog.text
    assert key not in logs and "dev@acme.example" not in logs.lower()


async def test_concurrent_duplicate_signups_create_one_account(tenant_client, sync_engine) -> None:
    before = _account_counts(sync_engine)
    responses = await asyncio.gather(*(
        tenant_client.post("/tenants", json={"name": "Concurrent", "email": email})
        for email in ("same@EXAMPLE.com", "same@example.com")
    ))
    created, duplicate = sorted(responses, key=lambda response: response.status_code)
    assert created.status_code == 201
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "email_taken"
    assert _account_counts(sync_engine) == tuple(count + 1 for count in before)


async def test_last_signup_step_failing_rolls_back_and_allows_retry(
    tenant_client, sync_engine, monkeypatch
) -> None:
    original = await _signup(tenant_client, "original@example.com")
    key = original["api_key"]
    before = _account_counts(sync_engine)
    # PostgreSQL's actual unique index rejects every candidate for the new key.
    with monkeypatch.context() as patch:
        patch.setattr(security, "generate_api_key", lambda: (key[4:12], key))
        failure = await tenant_client.post("/tenants", json={"name": "Retry", "email": "retry@example.com"})
    assert failure.status_code == 500
    assert failure.json()["error"]["code"] == "internal_error"
    assert _account_counts(sync_engine) == before

    fresh = security.generate_api_key()
    candidates = iter([(key[4:12], key), fresh])
    with monkeypatch.context() as patch:
        patch.setattr(security, "generate_api_key", lambda: next(candidates))
        retried = await _signup(tenant_client, "retry@example.com")
    assert retried["tenant_id"] != original["tenant_id"] and retried["api_key"] == fresh[1]


async def test_profiles_are_scoped_to_the_verified_tenant(tenant_client) -> None:
    a = await _signup(tenant_client, "a@example.com", "Tenant A")
    b = await _signup(tenant_client, "b@example.com", "Tenant B")
    headers = {"X-API-Key": a["api_key"], "X-Request-ID": str(uuid4())}
    foreign = await tenant_client.get(f"/tenants/{b['tenant_id']}", headers=headers)
    unknown = await tenant_client.get(f"/tenants/{uuid4()}", headers=headers)
    assert foreign.status_code == unknown.status_code == 404
    assert foreign.json() == unknown.json()
    assert foreign.json()["error"]["code"] == "not_found"

    invalid = await tenant_client.patch("/tenants/me", headers=headers,
                                        json={"tenant_id": b["tenant_id"], "name": "Renamed"})
    assert invalid.status_code == 422
    changed = await tenant_client.patch("/tenants/me", headers=headers, json={"name": "Renamed"})
    assert changed.status_code == 200
    assert changed.json()["name"] == "Renamed" and changed.json()["email"] == "a@example.com"
    changed = await tenant_client.patch("/tenants/me", headers=headers, json={"email": "new@EXAMPLE.com"})
    assert changed.status_code == 200
    assert changed.json()["name"] == "Renamed" and changed.json()["email"] == "new@example.com"
    duplicate = await tenant_client.patch("/tenants/me", headers=headers,
                                          json={"name": "Must roll back", "email": "b@EXAMPLE.com"})
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "email_taken"
    assert (await tenant_client.get("/tenants/me", headers=headers)).json() == changed.json()
    other = await tenant_client.get("/tenants/me", headers={"X-API-Key": b["api_key"]})
    assert other.json()["name"] == "Tenant B" and other.json()["email"] == "b@example.com"


async def test_concurrent_partial_updates_preserve_both_fields(tenant_client) -> None:
    account = await _signup(tenant_client, "before@example.com")
    headers = {"X-API-Key": account["api_key"]}
    name, email = await asyncio.gather(
        tenant_client.patch("/tenants/me", headers=headers, json={"name": "After"}),
        tenant_client.patch("/tenants/me", headers=headers, json={"email": "after@example.com"}),
    )
    assert name.status_code == email.status_code == 200
    profile = (await tenant_client.get("/tenants/me", headers=headers)).json()
    assert (profile["name"], profile["email"]) == ("After", "after@example.com")


async def test_missing_invalid_and_revoked_keys_return_the_same_401(tenant_client, sync_engine) -> None:
    account = await _signup(tenant_client, "key@example.com")
    key = account["api_key"]
    wrong_secret = key[:-1] + ("B" if key[-1] == "A" else "A")
    _, unknown = security.generate_api_key()
    request_id = str(uuid4())

    async def assert_unauthorized(presented: str | None) -> None:
        headers = {"X-Request-ID": request_id}
        if presented is not None:
            headers["X-API-Key"] = presented
        for response in (await tenant_client.get("/tenants/me", headers=headers),
                         await tenant_client.patch("/tenants/me", headers=headers, json={"name": "No"})):
            assert response.status_code == 401
            assert response.json() == {"error": {"code": "invalid_api_key", "message": "Invalid API key",
                                                 "request_id": request_id}}

    for presented in (None, "malformed", unknown, wrong_secret):
        await assert_unauthorized(presented)
    with sync_engine.begin() as conn:
        conn.execute(sa.update(ApiKey).where(ApiKey.tenant_id == UUID(account["tenant_id"]))
                     .values(revoked_at=sa.func.now()))
    await assert_unauthorized(key)
