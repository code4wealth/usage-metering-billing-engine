"""app/db/base.py and app/db/session.py without a database.

The session dependency and the readiness ping are pure control flow around an
engine object, so a stand-in engine is enough to pin their contract down; the
real psycopg path is covered by tests/integration (decision Q18-a).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timezone
from types import SimpleNamespace

from app.db.base import new_uuid, utcnow
from app.db.session import get_session, ping


def test_utcnow_is_aware_utc() -> None:
    now = utcnow()
    assert now.tzinfo is not None
    assert now.utcoffset() == timezone.utc.utcoffset(None)
    assert abs((now - datetime.now(UTC)).total_seconds()) < 5


def test_new_uuid_is_version_4_and_unique() -> None:
    generated = [new_uuid() for _ in range(100)]
    assert all(isinstance(value, uuid.UUID) and value.version == 4 for value in generated)
    assert len(set(generated)) == 100


class _AsyncContext:
    """Minimal `async with` stand-in for an engine connection / session."""

    def __init__(self, value, *, raises: Exception | None = None) -> None:
        self._value = value
        self._raises = raises
        self.exited = False

    async def __aenter__(self):
        if self._raises is not None:
            raise self._raises
        return self._value

    async def __aexit__(self, *exc_info) -> None:
        self.exited = True


class _FakeConnection:
    def __init__(self) -> None:
        self.statements: list[str] = []

    async def execute(self, statement) -> None:
        self.statements.append(str(statement))


async def test_ping_returns_true_when_select_one_answers() -> None:
    connection = _FakeConnection()
    engine = SimpleNamespace(connect=lambda: _AsyncContext(connection))
    assert await ping(engine) is True
    assert connection.statements == ["SELECT 1"]


async def test_ping_swallows_connection_errors() -> None:
    """Readiness must never raise into a 500 (docs/API.md /health/ready)."""
    engine = SimpleNamespace(connect=lambda: _AsyncContext(None, raises=OSError("refused")))
    assert await ping(engine) is False


async def test_get_session_yields_one_session_and_closes_it() -> None:
    """Invariant I10: one AsyncSession per request, from the app.state factory."""
    sentinel = object()
    context = _AsyncContext(sentinel)
    factory_calls: list[bool] = []

    def factory():
        factory_calls.append(True)
        return context

    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(session_factory=factory)))

    sessions = [session async for session in get_session(request)]

    assert sessions == [sentinel]
    assert factory_calls == [True], "the factory must be called exactly once per request"
    assert context.exited, "the session must be closed when the request ends"
