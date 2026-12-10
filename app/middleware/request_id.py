"""Request-id middleware (PRD.md NFR-5, docs/ARCHITECTURE.md section 12).

Accepts an inbound X-Request-ID only when it is UUID-shaped, otherwise it
generates a uuid4. Refusing arbitrary client text keeps request ids out of
log-injection territory (invariant I11: nothing untrusted in logs).
"""

from __future__ import annotations

import uuid

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response

from app.core.logging import request_id_var

HEADER = "X-Request-ID"


def _accepted_or_new(raw: str | None) -> str:
    if raw:
        try:
            return str(uuid.UUID(raw))
        except ValueError:
            pass
    return str(uuid.uuid4())


class RequestIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        request_id = _accepted_or_new(request.headers.get(HEADER))
        request.state.request_id = request_id
        token = request_id_var.set(request_id)
        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
        response.headers[HEADER] = request_id
        return response
