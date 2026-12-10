"""Request-scoped dependencies for authenticated tenant endpoints."""

from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from fastapi.security import APIKeyHeader
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import RATE_LIMITED, AppError
from app.db.session import get_session
from app.services.auth import Credential, authenticate

Session = Annotated[AsyncSession, Depends(get_session)]
_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


async def current_key(
    request: Request, session: Session, presented: Annotated[str | None, Depends(_key_header)]
) -> Credential:
    credential = await authenticate(session, presented)
    request.state.tenant_id = credential.tenant_id
    if not request.app.state.key_limits.allow(str(credential.key_id), request.app.state.settings.rate_limit_per_minute):
        raise AppError(429, RATE_LIMITED, "Too many requests")
    return credential


CurrentKey = Annotated[Credential, Depends(current_key)]


async def current_tenant(key: CurrentKey) -> UUID:
    return key.tenant_id


CurrentTenant = Annotated[UUID, Depends(current_tenant)]
