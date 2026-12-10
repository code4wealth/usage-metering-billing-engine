"""The error envelope (docs/ENGINEERING_SPEC.md section 12, invariant I11)."""

from __future__ import annotations

from fastapi import APIRouter, FastAPI, HTTPException
from pydantic import BaseModel

from app.core.errors import (
    INTERNAL_ERROR,
    NOT_FOUND,
    RATE_LIMITED,
    VALIDATION_ERROR,
    AppError,
    register_error_handlers,
)


class Body(BaseModel):
    input_tokens: int
    output_tokens: int


def _app() -> FastAPI:
    app = FastAPI()
    register_error_handlers(app)
    router = APIRouter()

    @router.post("/echo")
    async def echo(body: Body) -> dict[str, int]:
        return body.model_dump()

    @router.get("/missing")
    async def missing() -> None:
        raise HTTPException(status_code=404, detail="Not found")

    @router.get("/explode")
    async def explode() -> None:
        raise RuntimeError("psycopg://metering:super_secret@db:5432/metering blew up")

    app.include_router(router)
    return app


def _client():
    """raise_app_exceptions=False because Starlette's ServerErrorMiddleware sends
    the 500 response and then re-raises so the server can log it. We want to
    assert on the response the client actually receives."""
    from httpx import ASGITransport, AsyncClient

    transport = ASGITransport(app=_app(), raise_app_exceptions=False)
    return AsyncClient(transport=transport, base_url="http://testserver")


async def test_every_error_uses_the_envelope_shape() -> None:
    """Q10: no error escapes as FastAPI's default {"detail": ...}."""
    async with _client() as c:
        validation = await c.post("/echo", json={"input_tokens": "not-an-int", "output_tokens": 1})
        missing = await c.get("/missing")
        explode = await c.get("/explode")

    for response in (validation, missing, explode):
        body = response.json()
        assert set(body) == {"error"}, body
        assert set(body["error"]) == {"code", "message", "request_id"}, body
        assert "detail" not in body


async def test_status_codes_and_catalog_codes() -> None:
    async with _client() as c:
        validation = await c.post("/echo", json={})
        missing = await c.get("/missing")
        explode = await c.get("/explode")
    assert (validation.status_code, validation.json()["error"]["code"]) == (422, VALIDATION_ERROR)
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, NOT_FOUND)
    assert (explode.status_code, explode.json()["error"]["code"]) == (500, INTERNAL_ERROR)


async def test_unhandled_error_leaks_neither_traceback_nor_secrets(caplog) -> None:
    """I11: a driver message containing credentials must not reach the client or logs."""
    async with _client() as c:
        response = await c.get("/explode")
    body = response.text
    assert "super_secret" not in body and "super_secret" not in caplog.text
    assert "Traceback" not in body
    assert "RuntimeError" not in body
    assert response.json()["error"]["message"] == "Internal server error"


async def test_validation_error_does_not_echo_submitted_values() -> None:
    """I11: FastAPI's exc.errors() can contain the submitted value."""
    async with _client() as c:
        response = await c.post("/echo", json={"input_tokens": "hunter2", "output_tokens": 1})
    assert "hunter2" not in response.text


async def test_app_error_keeps_its_own_code_and_status() -> None:
    from app.core.errors import QUOTA_CALLS_EXCEEDED

    app = FastAPI()
    register_error_handlers(app)

    @app.get("/quota")
    async def quota() -> None:
        raise AppError(429, QUOTA_CALLS_EXCEEDED, "Monthly API call limit reached")

    from httpx import ASGITransport, AsyncClient

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        response = await c.get("/quota")
    assert response.status_code == 429
    assert response.headers.get("Retry-After") is None  # added by the quota layer in Phase 8
    assert response.json()["error"]["code"] == QUOTA_CALLS_EXCEEDED


async def test_rate_limited_code_is_reserved_for_429() -> None:
    assert RATE_LIMITED == "rate_limited"


async def test_validation_log_drops_the_submitted_value(caplog) -> None:
    """I11 on the log side: pydantic's `input` field holds what the client sent -
    for POST /tenants that will be a secret - so it must not reach the log either.
    The handler keeps the location and the error type, which is what an operator
    needs, and drops the value."""
    import logging

    caplog.set_level(logging.WARNING, logger="app.errors")
    async with _client() as c:
        response = await c.post(
            "/echo", json={"input_tokens": "sk_live_should_not_be_logged", "output_tokens": 1}
        )

    assert response.status_code == 422
    logged = [record for record in caplog.records if record.name == "app.errors"]
    assert logged, "the handler must log the validation failure"
    for record in logged:
        errors = getattr(record, "errors", None)
        assert errors, "the log line must still say which field failed"
        assert "sk_live_should_not_be_logged" not in str(errors)
        assert all("input" not in error for error in errors)
