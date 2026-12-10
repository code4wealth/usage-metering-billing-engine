"""Commit the claim, quota reservation, ledger and replay snapshot together."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.repositories import billing, idempotency, tenants, usage
from app.schemas.usage import MeteredResponse, TokenCounts
from app.services import quota, subscriptions
from app.services.auth import Credential
from app.services.idempotency import claim_or_replay
from app.services.pricing import usage_cost
from app.utils.time import month_bounds


async def simulate(session: AsyncSession, key: Credential, body: TokenCounts,
                   idem_key: str, request_id: UUID, ttl: int) -> tuple[MeteredResponse, bool]:
    now, tenant_id = utcnow(), key.tenant_id
    path = "/v1/usage/simulate"
    try:
        async with session.begin():
            # Take the shared billing lock before an idempotency FK acquires a
            # weaker lock on the same tenant; avoid lock upgrades under contention.
            await tenants.lock(session, tenant_id, shared=True)
            # A webhook could have changed the plan after the HTTP billing gate.
            plan = await subscriptions.metered_plan(session, tenant_id)
            claim_id, replay = await claim_or_replay(session, tenant_id, idem_key, path, body, now, ttl)
            if replay is not None:
                return replay, True
            totals = await quota.take(session, tenant_id, now, body.total, plan)
            cost = usage_cost(body.input_tokens, body.output_tokens, plan.input_rate_micro_per_million,
                              plan.output_rate_micro_per_million)
            record_id = await usage.append(session, tenant_id, key.key_id, request_id, path, now, idem_key,
                                           body.input_tokens, body.output_tokens, cost,
                                           plan.input_rate_micro_per_million, plan.output_rate_micro_per_million)
            await billing.accrue_if_invoiced(session, tenant_id, month_bounds(now)[0].date(), cost)
            response = MeteredResponse(request_id=record_id, total_tokens=body.total, cost_micro_usd=cost, usage=totals)
            await idempotency.complete(session, tenant_id, claim_id, response.model_dump(mode="json"))
            return response, False
    except quota.QuotaExceeded:
        raise await quota.rejection(session, tenant_id, now, plan) from None
