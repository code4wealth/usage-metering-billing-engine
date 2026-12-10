"""Current entitlements, the metered-only billing gate, and hosted Checkout."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ALREADY_SUBSCRIBED, BILLING_PAST_DUE, BILLING_UNPAID, AppError
from app.core.errors import NOT_FOUND
from app.db.base import utcnow
from app.repositories import subscriptions, tenants
from app.schemas.subscriptions import CheckoutLink, PlanInfo, SubscriptionInfo
from app.services.stripe_gateway import StripeGateway
from app.utils.time import month_bounds


async def plans(session: AsyncSession) -> list[PlanInfo]:
    return [PlanInfo.model_validate(p) for p in await subscriptions.plans(session)]


async def current(session: AsyncSession, tenant_id: UUID) -> SubscriptionInfo:
    sub, plan = await subscriptions.current(session, tenant_id)
    start, end = month_bounds(utcnow()) if plan.code == "free" else (sub.current_period_start, sub.current_period_end)
    return SubscriptionInfo(id=sub.id, plan=plan.code, status=sub.status,
                            current_period_start=start, current_period_end=end)


async def metered_plan(session: AsyncSession, tenant_id: UUID) -> PlanInfo:
    sub, plan = await subscriptions.current(session, tenant_id)
    if sub.status == "past_due":
        raise AppError(402, BILLING_PAST_DUE, "Subscription payment is past due")
    if sub.status == "unpaid":
        raise AppError(402, BILLING_UNPAID, "Subscription is unpaid")
    return PlanInfo.model_validate(plan)


async def checkout(session: AsyncSession, tenant_id: UUID, gateway: StripeGateway) -> CheckoutLink:
    async with session.begin():
        sub, plan = await subscriptions.current(session, tenant_id)
        if plan.code != "free":
            raise AppError(409, ALREADY_SUBSCRIBED, "Already subscribed to Pro")
        tenant = await tenants.get(session, tenant_id)
        free_id, customer = sub.id, tenant.stripe_customer_id
    return CheckoutLink(checkout_url=await gateway.checkout(tenant_id, free_id, customer))


async def portal(session: AsyncSession, tenant_id: UUID, gateway: StripeGateway) -> dict[str, str]:
    async with session.begin():
        customer = (await tenants.get(session, tenant_id)).stripe_customer_id
    if not customer:
        raise AppError(404, NOT_FOUND, "No Stripe customer for this workspace")
    return {"portal_url": await gateway.portal(customer)}
