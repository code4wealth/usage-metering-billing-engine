"""Tenant registration and profile endpoints (API contract, rows 3–6)."""

from uuid import UUID

from fastapi import APIRouter, Response

from app.api.deps import CurrentTenant, Session
from app.schemas.tenants import TenantCreate, TenantProfile, TenantRegistered, TenantUpdate
from app.services import tenants

router = APIRouter(prefix="/tenants", tags=["tenants"])


@router.post("", status_code=201)
async def register(body: TenantCreate, response: Response, session: Session) -> TenantRegistered:
    response.headers["Cache-Control"] = "no-store"
    return await tenants.register(session, body)


@router.get("/me")
async def my_profile(caller: CurrentTenant, session: Session) -> TenantProfile:
    return await tenants.get_profile(session, caller)


@router.patch("/me")
async def update_profile(body: TenantUpdate, caller: CurrentTenant, session: Session) -> TenantProfile:
    return await tenants.update_profile(session, caller, body)


@router.get("/{tenant_id}")
async def profile_by_id(tenant_id: UUID, caller: CurrentTenant, session: Session) -> TenantProfile:
    return await tenants.get_profile(session, caller, requested_id=tenant_id)
