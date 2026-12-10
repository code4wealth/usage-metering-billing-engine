"""Atomic signup and tenant-scoped profile operations (FR-1 and FR-2)."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from psycopg.errors import UniqueViolation
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import EMAIL_TAKEN, NOT_FOUND, AppError
from app.db.base import utcnow
from app.models import Tenant
from app.repositories import tenants
from app.schemas.tenants import TenantCreate, TenantProfile, TenantRegistered, TenantUpdate
from app.services.auth import issue_key
from app.utils.time import month_bounds


@asynccontextmanager
async def _profile_write(session: AsyncSession) -> AsyncIterator[None]:
    try:
        async with session.begin():
            yield
    except IntegrityError as exc:
        if isinstance(exc.orig, UniqueViolation) and exc.orig.diag.constraint_name == "uq_tenants_email":
            raise AppError(409, EMAIL_TAKEN, "Email already registered") from None
        raise


async def register(session: AsyncSession, body: TenantCreate) -> TenantRegistered:
    async with _profile_write(session):
        tenant_id = await tenants.create(session, body.name, body.email)
        now = utcnow()
        start, end = month_bounds(now)
        await tenants.add_free_subscription(session, tenant_id, start, end, now)
        issued = await issue_key(session, tenant_id)
    return TenantRegistered(tenant_id=tenant_id, api_key=issued.api_key)


def _profile(tenant: Tenant | None) -> TenantProfile:
    if tenant is None:
        raise AppError(404, NOT_FOUND, "Tenant not found")
    return TenantProfile.model_validate(tenant)


async def get_profile(
    session: AsyncSession, tenant_id: UUID, requested_id: UUID | None = None
) -> TenantProfile:
    if requested_id is not None and requested_id != tenant_id:
        raise AppError(404, NOT_FOUND, "Tenant not found")
    return _profile(await tenants.get(session, tenant_id))


async def update_profile(session: AsyncSession, tenant_id: UUID, body: TenantUpdate) -> TenantProfile:
    async with _profile_write(session):
        tenant = await tenants.update_profile(session, tenant_id, body.name, body.email)
        return _profile(tenant)
