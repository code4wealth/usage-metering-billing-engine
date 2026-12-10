"""Liveness and readiness endpoints (docs/API.md rows 1-2).

GET /health        -> 200 {"status": "ok"}                 (liveness, no I/O)
GET /health/ready  -> 200 {"status": "ready", "database": "ok"}
                      503 {"status": "unavailable", "database": "not_configured"}
                      503 {"status": "unavailable", "database": "unreachable"}

Both are unauthenticated and exempt from rate limiting (decision D-9). The
router contains no SQL and no business logic (invariant I12): it calls
app.db.session.ping, which owns the query.
"""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.db import session as db_session

router = APIRouter(tags=["health"])

OK = 200
SERVICE_UNAVAILABLE = 503


@router.get("/", include_in_schema=False, status_code=OK)
async def service_root() -> dict[str, str]:
    """Friendly root index outside the 18-route OpenAPI contract."""
    return {
        "service": "Usage Metering & Billing Engine",
        "docs": "/docs",
        "health": "/health",
        "ready": "/health/ready",
    }


@router.get("/health", status_code=OK)
async def health() -> dict[str, str]:
    """Liveness: the process is up and serving. Deliberately does no I/O."""
    return {"status": "ok"}


@router.get("/health/ready")
async def health_ready(request: Request) -> JSONResponse:
    """Readiness: can this process reach PostgreSQL right now?"""
    engine = getattr(request.app.state, "engine", None)
    if engine is None:
        return JSONResponse(
            status_code=SERVICE_UNAVAILABLE,
            content={"status": "unavailable", "database": "not_configured"},
        )
    if await db_session.ping(engine):
        return JSONResponse(
            status_code=OK, content={"status": "ready", "database": "ok"}
        )
    return JSONResponse(
        status_code=SERVICE_UNAVAILABLE,
        content={"status": "unavailable", "database": "unreachable"},
    )
