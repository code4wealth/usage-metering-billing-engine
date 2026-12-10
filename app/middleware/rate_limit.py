"""Per-peer signup limit (D-5), applied before the request body is read."""

import logging
from collections import Counter, deque
from time import monotonic

from fastapi.responses import JSONResponse
from starlette._utils import get_route_path
from starlette.requests import Request
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.errors import RATE_LIMITED, envelope

logger = logging.getLogger(__name__)


class MinuteWindow:
    def __init__(self) -> None:
        self.hits: deque[tuple[float, str]] = deque()
        self.counts: Counter[str] = Counter()

    def allow(self, peer: str, limit: int) -> bool:
        # No await during the check/update on the app event loop. The shared
        # queue also expires IPs that never send a second request.
        now = monotonic()
        while self.hits and self.hits[0][0] <= now - 60:
            _, old_peer = self.hits.popleft()
            self.counts[old_peer] -= 1
            if not self.counts[old_peer]:
                del self.counts[old_peer]
        if self.counts[peer] >= limit:
            return False
        self.hits.append((now, peer))
        self.counts[peer] += 1
        return True

class PublicRateLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.window = MinuteWindow()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and (scope["method"], get_route_path(scope)) in {
            ("POST", "/tenants"), ("GET", "/plans"),
        }:
            request = Request(scope)
            peer = request.client.host if request.client else ""
            if not self.window.allow(peer, request.app.state.settings.rate_limit_per_minute):
                logger.info("public rate limit reached", extra={"code": RATE_LIMITED})
                body = envelope(RATE_LIMITED, "Too many requests", request.state.request_id)
                await JSONResponse(body, status_code=429)(scope, receive, send)
                return
        await self.app(scope, receive, send)
