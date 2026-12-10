from fastapi import APIRouter, Request

from app.api.deps import CurrentTenant, Session
from app.schemas.subscriptions import CheckoutLink, CheckoutRequest, PlanInfo, SubscriptionInfo
from app.services import subscriptions

router = APIRouter(tags=["subscriptions"])


@router.get("/plans")
async def plans(session: Session) -> list[PlanInfo]:
    return await subscriptions.plans(session)


@router.get("/subscriptions/current")
async def current(caller: CurrentTenant, session: Session) -> SubscriptionInfo:
    return await subscriptions.current(session, caller)


@router.post("/subscriptions", status_code=201)
async def checkout(caller: CurrentTenant, session: Session, request: Request,
                   body: CheckoutRequest = CheckoutRequest()) -> CheckoutLink:
    return await subscriptions.checkout(session, caller, request.app.state.stripe)


@router.post("/billing/portal", status_code=201)
async def portal(caller: CurrentTenant, session: Session, request: Request) -> dict[str, str]:
    return await subscriptions.portal(session, caller, request.app.state.stripe)
