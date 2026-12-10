"""Signup/profile validation, offline email normalization and the public rate limit."""

from datetime import UTC, datetime
from pathlib import Path

import pytest
import yaml
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from app.main import create_app
from app.middleware import rate_limit
from app.schemas.tenants import TenantCreate, TenantUpdate
from app.utils.time import month_bounds


def test_compose_postgres_omits_email_values_from_constraint_logs() -> None:
    compose = Path(__file__).resolve().parents[2] / "docker-compose.yml"
    command = yaml.safe_load(compose.read_text(encoding="utf-8"))["services"]["db"]["command"]
    assert {"log_error_verbosity=terse", "log_parameter_max_length=0",
            "log_parameter_max_length_on_error=0"}.issubset(command)


@pytest.mark.parametrize("name", ["", "   ", "x" * 101, "A\0B"])
def test_signup_rejects_invalid_names(name: str) -> None:
    with pytest.raises(ValidationError):
        TenantCreate(name=name, email="valid@example.com")


def test_valid_name_boundary_and_normalized_email() -> None:
    body = TenantCreate(name="x" * 100, email="dev@ACME.example")
    assert len(body.name) == 100 and body.email == "dev@acme.example"


@pytest.mark.parametrize("payload", [{}, {"name": None}, {"name": "A", "email": None},
                                     {"email": "invalid"}, {"email": "a@example.com", "id": "other"}])
def test_patch_requires_only_nonnull_profile_fields(payload) -> None:
    with pytest.raises(ValidationError):
        TenantUpdate.model_validate(payload)


def test_subscription_month_is_utc_across_the_year_boundary() -> None:
    now = datetime.fromisoformat("2027-01-01T00:15:00+05:30")
    assert month_bounds(now) == (datetime(2026, 12, 1, tzinfo=UTC), datetime(2027, 1, 1, tzinfo=UTC))


async def test_signup_attempts_are_limited_per_peer_until_the_window_expires(
    make_settings, monkeypatch, capsys
) -> None:
    app = create_app(make_settings(rate_limit_per_minute=1,
                                   database_url="postgresql+psycopg://unused.invalid/unused"))
    first = ASGITransport(app=app, client=("192.0.2.1", 5000))
    second = ASGITransport(app=app, client=("192.0.2.2", 5000))
    now = 100.0
    monkeypatch.setattr(rate_limit, "monotonic", lambda: now)
    invalid = {"name": "Test", "email": "bad-address", "private-field@example.com": 1}
    async with (app.router.lifespan_context(app),
                AsyncClient(transport=first, base_url="http://testserver") as a,
                AsyncClient(transport=second, base_url="http://testserver") as b):
        assert (await a.post("/tenants", json=invalid)).status_code == 422
        assert (await b.post("/tenants", json=invalid)).status_code == 422
        now += 59
        blocked = await a.post("/tenants", content=b"{", headers={"Content-Type": "application/json"})
        assert blocked.status_code == 429
        assert blocked.json()["error"]["code"] == "rate_limited"
        assert blocked.json()["error"]["request_id"] == blocked.headers["X-Request-ID"]
        assert (await a.get("/health")).status_code == 200
        now += 1
        assert (await a.post("/tenants", json=invalid)).status_code == 422
    logs = capsys.readouterr().out
    assert "private-field@example.com" not in logs and "bad-address" not in logs
