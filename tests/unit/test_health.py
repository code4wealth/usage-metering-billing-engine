"""GET /health and GET /health/ready (docs/API.md rows 1-2, decision D-9)."""

from __future__ import annotations

from app.db import session as db_session


async def test_health_is_200_ok(client) -> None:
    response = await client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_root_index_returns_service_links_outside_openapi(client) -> None:
    response = await client.get("/")
    assert response.status_code == 200
    assert response.json()["docs"] == "/docs"
    openapi = await client.get("/openapi.json")
    assert "/" not in openapi.json()["paths"]


async def test_ready_is_503_not_configured_without_an_engine(client) -> None:
    """No lifespan ran, so there is no engine: report honestly, never a fake 200."""
    response = await client.get("/health/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable", "database": "not_configured"}


async def test_ready_is_200_when_the_database_answers(app, client, monkeypatch) -> None:
    async def fake_ping(engine) -> bool:
        return True

    monkeypatch.setattr(db_session, "ping", fake_ping)
    app.state.engine = object()  # ping is patched, so only presence matters
    response = await client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ready", "database": "ok"}


async def test_ready_is_503_unreachable_when_the_database_refuses(app, client, monkeypatch) -> None:
    async def fake_ping(engine) -> bool:
        return False

    monkeypatch.setattr(db_session, "ping", fake_ping)
    app.state.engine = object()
    response = await client.get("/health/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable", "database": "unreachable"}


async def test_health_endpoints_are_unauthenticated(client) -> None:
    """D-9 exempts /health and /health/ready; neither may demand an API key."""
    assert (await client.get("/health")).status_code == 200
    assert (await client.get("/health/ready")).status_code == 503


async def test_openapi_lists_both_health_paths(client) -> None:
    response = await client.get("/openapi.json")
    assert response.status_code == 200
    assert {"/health", "/health/ready"} <= set(response.json()["paths"])


async def test_lifespan_builds_a_real_engine_and_reports_unreachable(
    make_settings, caplog, capsys
) -> None:
    """End-to-end startup without a database: the lifespan must build the engine,
    `/health/ready` must answer 503 `unreachable` (not 200, not a crash), and
    shutdown must dispose it. Port 54329 is used because nothing listens there on
    a dev machine either, so this test passes with and without `metering-db`.
    """
    from httpx import ASGITransport, AsyncClient

    from app.main import create_app

    dead = make_settings(
        database_url="postgresql+psycopg://metering:test_dummy@127.0.0.1:54329/metering_test"
    )
    app = create_app(dead)

    async with app.router.lifespan_context(app):
        assert app.state.engine is not None
        assert app.state.session_factory is not None
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as live:
            healthy = await live.get("/health")
            ready = await live.get("/health/ready")
        assert healthy.status_code == 200
        assert ready.status_code == 503
        assert ready.json() == {"status": "unavailable", "database": "unreachable"}
        engine = app.state.engine

    # D-18: on a Proactor loop psycopg raises InterfaceError before it ever
    # dials, so a 503 "unreachable" would really mean "wrong event loop". The
    # ping logs the exception *type* (never the driver message, which can carry
    # the DSN - I11), so the two causes are tellable apart in the log.
    pings = [r for r in caplog.records if r.getMessage() == "readiness ping failed"]
    assert pings, "the readiness failure must be logged with its reason"
    assert pings[0].levelname == "WARNING"
    assert pings[0].error != "InterfaceError", "psycopg cannot use this event loop (D-18)"
    assert pings[0].error == "OperationalError", "a closed port must look like a down database"

    # The JSON line is what an operator actually reads: request_id comes from the
    # middleware's ContextVar, and the DSN password must never appear (I11).
    import json

    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines() if line.strip()]
    logged = [entry for entry in lines if entry["message"] == "readiness ping failed"]
    assert logged and logged[0]["request_id"] != "-", "the ping ran inside a request"
    assert logged[0]["error"] == "OperationalError"
    assert "test_dummy" not in json.dumps(lines)

    # dispose() empties the pool: no connection may stay open after shutdown.
    status = engine.sync_engine.pool.status()
    assert "Connections in pool: 0" in status, status
    assert "Current Checked out connections: 0" in status, status
