"""The reservation is the decision; a post-rollback read only selects the error message."""

from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import QUOTA_CALLS_EXCEEDED, QUOTA_TOKENS_EXCEEDED, AppError
from app.repositories import usage
from app.schemas.subscriptions import PlanInfo
from app.schemas.usage import UsageTotals
from app.utils.time import month_bounds


class QuotaExceeded(Exception):
    pass


async def take(session: AsyncSession, tenant_id: UUID, at: datetime, tokens: int, plan: PlanInfo) -> UsageTotals:
    period = month_bounds(at)[0].date()
    result = await usage.reserve(session, tenant_id, period, tokens, plan.monthly_call_limit, plan.monthly_token_limit)
    if result is None:
        raise QuotaExceeded
    calls, used = result
    return UsageTotals(api_calls_used=calls, tokens_used=used, api_calls_limit=plan.monthly_call_limit,
                       tokens_limit=plan.monthly_token_limit)


async def rejection(session: AsyncSession, tenant_id: UUID, at: datetime, plan: PlanInfo) -> AppError:
    start, end = month_bounds(at)
    calls, _ = await usage.counts(session, tenant_id, start.date())
    code, message = QUOTA_TOKENS_EXCEEDED, "Monthly token limit reached"
    if calls >= plan.monthly_call_limit:
        code, message = QUOTA_CALLS_EXCEEDED, "Monthly API call limit reached"
    # Round up to the next whole second, including the final partial second of a month.
    seconds = -((at - end) // timedelta(seconds=1))
    return AppError(429, code, message, headers={"Retry-After": str(seconds)})
