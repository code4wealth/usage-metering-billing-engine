from typing import Annotated

from fastapi import APIRouter, Header, Request

from app.api.deps import Session
from app.services import webhooks

router = APIRouter(tags=["webhooks"])


@router.post("/webhooks/stripe")
async def stripe_event(request: Request, session: Session, stripe_signature: Annotated[str | None, Header()] = None) -> dict[str, bool]:
    await webhooks.handle(session, request.app.state.stripe, await request.body(), stripe_signature)
    return {"received": True}
