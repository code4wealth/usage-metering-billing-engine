"""Request-id middleware (PRD.md NFR-5) and its tie into the error envelope."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, FastAPI, Request
from httpx import ASGITransport, AsyncClient

from app.core.errors import AppError, register_error_handlers
from app.core.logging import request_id_var
from app.middleware.request_id import HEADER, RequestIdMiddleware


def _probe_app() -> FastAPI:
    """Routes that expose the resolved id and raise a domain error."""
    app = FastAPI()
    app.add_middleware(RequestIdMiddleware)
    register_error_handlers(app)
    router = APIRouter()

    @router.get("/probe")
    async def probe(request: Request) -> dict[str, str]:
        return {"state": request.state.request_id, "contextvar": request_id_var.get()}

    @router.get("/boom")
    async def boom() -> None:
        raise AppError(409, "email_taken", "That email is already registered")

    app.include_router(router)
    return app


def _client(app: FastAPI) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")


async def test_generated_id_is_a_uuid_and_differs_per_request(client) -> None:
    first = (await client.get("/health")).headers[HEADER]
    second = (await client.get("/health")).headers[HEADER]
    assert uuid.UUID(first) and uuid.UUID(second)
    assert first != second


async def test_valid_inbound_id_is_accepted_verbatim(client) -> None:
    inbound = str(uuid.uuid4())
    response = await client.get("/health", headers={HEADER: inbound})
    assert response.headers[HEADER] == inbound


async def test_non_uuid_inbound_id_is_replaced(client) -> None:
    """Untrusted header text must never become an id or reach logs (I11)."""
    response = await client.get("/health", headers={HEADER: "evil\r\nX-Injected: 1"})
    returned = response.headers[HEADER]
    assert uuid.UUID(returned)  # a real UUID, not the attacker's string
    assert "Injected" not in returned


async def test_state_and_contextvar_agree_inside_the_request() -> None:
    inbound = str(uuid.uuid4())
    async with _client(_probe_app()) as c:
        body = (await c.get("/probe", headers={HEADER: inbound})).json()
    assert body == {"state": inbound, "contextvar": inbound}


async def test_contextvar_is_reset_after_the_request() -> None:
    async with _client(_probe_app()) as c:
        await c.get("/probe")
    assert request_id_var.get() == "-"


async def test_error_body_carries_the_same_request_id() -> None:
    async with _client(_probe_app()) as c:
        response = await c.get("/boom")
    assert response.status_code == 409
    assert response.json()["error"]["request_id"] == response.headers[HEADER]
