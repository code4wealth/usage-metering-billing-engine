"""App factory, router mounting, scheduler start/stop.

Source: docs/ARCHITECTURE.md sections 3 and 12; docs/ENGINEERING_SPEC.md
sections 1, 2, 11, 12; decisions D-9, D-17.

Configuration is validated in the lifespan, not at import time. Spec section 2
says settings are "validated at startup by pydantic-settings", and validating at
import would break every tool that merely imports this module (pytest
collection, `alembic env.py`, an editor's language server) on a machine without
a valid `.env`. The app still refuses to *start* on bad configuration: uvicorn
imports the module, then runs the lifespan, which raises.

Layering (I12): this file only wires HTTP -> services -> repositories. It holds
no SQL and no business rules. Its scheduler uses the same session factory.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.routers import health as health_router
from app.api.routers import keys, metering, reports, subscriptions, webhooks
from app.api.routers import tenants as tenants_router
from app.core.config import Settings, get_settings
from app.core.errors import register_error_handlers
from app.core.logging import configure_logging
from app.db.engine import build_engine
from app.db.session import build_session_factory
from app.middleware.rate_limit import MinuteWindow, PublicRateLimitMiddleware
from app.middleware.request_id import RequestIdMiddleware
from app.services.stripe_gateway import StripeGateway
from app.services.scheduler import build_scheduler

logger = logging.getLogger("app.main")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the ASGI app.

    Pass explicit `settings` in tests; leave it None for `uvicorn app.main:app`,
    where the lifespan resolves and validates them from the environment/.env.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        resolved = settings if settings is not None else get_settings()
        configure_logging(resolved.log_level)
        app.state.settings = resolved
        engine = build_engine(resolved)
        app.state.engine = engine
        app.state.session_factory = build_session_factory(engine)
        app.state.stripe = StripeGateway(resolved)
        scheduler = build_scheduler(app.state.session_factory)
        scheduler.start()
        app.state.scheduler = scheduler
        logger.info("startup complete", extra={"app_env": resolved.app_env})
        try:
            yield
        finally:
            scheduler.shutdown(wait=False)
            await engine.dispose()
            logger.info("shutdown complete")

    app = FastAPI(title="Usage Metering & Billing Engine", version="0.1.0", lifespan=lifespan)

    if settings is not None:
        # Already validated by pydantic when the caller built it.
        configure_logging(settings.log_level)
        app.state.settings = settings

    app.state.key_limits = MinuteWindow()
    app.add_middleware(PublicRateLimitMiddleware)
    app.add_middleware(RequestIdMiddleware)
    register_error_handlers(app)
    app.include_router(health_router.router)
    app.include_router(tenants_router.router)
    app.include_router(keys.router)
    app.include_router(subscriptions.router)
    app.include_router(metering.router)
    app.include_router(webhooks.router)
    app.include_router(reports.router)
    return app


app = create_app()
