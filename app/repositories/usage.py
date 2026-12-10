from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import UsageCounter, UsageRecord


async def reserve(session: AsyncSession, tenant_id: UUID, period: date, tokens: int,
                  call_limit: int, token_limit: int) -> tuple[int, int] | None:
    await session.execute(insert(UsageCounter).values(tenant_id=tenant_id, period_start=period,
                          api_calls_used=0, tokens_used=0).on_conflict_do_nothing())
    calls = UsageCounter.api_calls_used + 1
    used = UsageCounter.tokens_used + tokens
    statement = (update(UsageCounter).where(UsageCounter.tenant_id == tenant_id, UsageCounter.period_start == period,
                 calls <= call_limit, used <= token_limit).values(api_calls_used=calls, tokens_used=used)
                 .returning(UsageCounter.api_calls_used, UsageCounter.tokens_used))
    return (await session.execute(statement)).tuples().one_or_none()


async def counts(session: AsyncSession, tenant_id: UUID, period: date) -> tuple[int, int]:
    row = (await session.execute(select(UsageCounter.api_calls_used, UsageCounter.tokens_used)
           .where(UsageCounter.tenant_id == tenant_id, UsageCounter.period_start == period))).tuples().one_or_none()
    return row or (0, 0)


async def append(session: AsyncSession, tenant_id: UUID, key_id: UUID, request_id: UUID, path: str,
                 now: datetime, idem_key: str, input_tokens: int, output_tokens: int, cost: int,
                 input_rate: int, output_rate: int) -> UUID:
    statement = insert(UsageRecord).values(
        tenant_id=tenant_id, api_key_id=key_id, endpoint=path, requested_at=now, idempotency_key=idem_key,
        input_tokens=input_tokens, output_tokens=output_tokens, total_tokens=input_tokens + output_tokens,
        cost_micro_usd=cost, input_rate_micro_per_million=input_rate, output_rate_micro_per_million=output_rate,
        call_count=1, status="succeeded")
    # X-Request-ID is a correlation hint. Two independent requests may reuse it.
    statement = statement.on_conflict_do_nothing(index_elements=[UsageRecord.request_id]).returning(UsageRecord.request_id)
    while True:
        accepted = await session.scalar(statement.values(request_id=request_id))
        if accepted is not None:
            return accepted
        request_id = uuid4()


async def cost_sum(session: AsyncSession, tenant_id: UUID, start: datetime, end: datetime) -> int:
    amount = await session.scalar(select(func.coalesce(func.sum(UsageRecord.cost_micro_usd), 0)).where(
        UsageRecord.tenant_id == tenant_id, UsageRecord.requested_at >= start, UsageRecord.requested_at < end,
        UsageRecord.status == "succeeded"))
    return int(amount)
