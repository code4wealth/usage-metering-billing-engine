from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response

from app.api.deps import CurrentKey, Session
from app.schemas.usage import MeteredResponse, TokenCounts
from app.services import metering, subscriptions

router = APIRouter(tags=["usage"])


async def require_eligible_plan(key: CurrentKey, session: Session) -> None:
    async with session.begin():
        await subscriptions.metered_plan(session, key.tenant_id)


@router.post("/v1/usage/simulate", dependencies=[Depends(require_eligible_plan)])
async def simulate(body: TokenCounts, key: CurrentKey, session: Session, request: Request, response: Response,
                    idempotency_key: Annotated[str, Header(min_length=8, max_length=128, pattern=r"^[^\x00]+$")]) -> MeteredResponse:
    result, replayed = await metering.simulate(session, key, body, idempotency_key,
                         UUID(request.state.request_id), request.app.state.settings.idempotency_ttl_hours)
    if replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result
