from uuid import UUID

from fastapi import APIRouter, Response

from app.api.deps import CurrentTenant, Session
from app.schemas.keys import KeyCreate, KeyDetails, KeyInfo, KeyIssued
from app.services import auth

router = APIRouter(prefix="/api-keys", tags=["keys"])


@router.post("", status_code=201)
async def create_key(caller: CurrentTenant, session: Session, response: Response, body: KeyCreate = KeyCreate()) -> KeyIssued:
    response.headers["Cache-Control"] = "no-store"
    return await auth.create_key(session, caller, body.label)


@router.get("")
async def list_keys(caller: CurrentTenant, session: Session, details: bool = False) -> list[KeyDetails | KeyInfo]:
    return await auth.list_keys(session, caller, details)


@router.delete("/{key_id}", status_code=204)
async def revoke(key_id: UUID, caller: CurrentTenant, session: Session) -> Response:
    await auth.revoke_key(session, caller, key_id)
    return Response(status_code=204)
