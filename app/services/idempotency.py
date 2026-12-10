"""An uncommitted claim, its ledger entry and its response have one lifetime."""

import hashlib
import json
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import IDEMPOTENCY_KEY_REUSE, AppError
from app.repositories import idempotency
from app.schemas.usage import MeteredResponse, TokenCounts


async def claim_or_replay(session: AsyncSession, tenant_id: UUID, key: str, path: str, body: TokenCounts,
                          now: datetime, ttl: int) -> tuple[UUID | None, MeteredResponse | None]:
    canonical = json.dumps(body.model_dump(), sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(f"POST\n{path}\n{canonical}".encode()).hexdigest()
    claim_id, prior = await idempotency.claim(session, tenant_id, key, digest, now, now + timedelta(hours=ttl))
    if prior is None:
        return claim_id, None
    if prior.request_hash != digest:
        raise AppError(422, IDEMPOTENCY_KEY_REUSE, "Idempotency key was used for a different request")
    if prior.state != "completed" or prior.response_status != 200:
        raise RuntimeError("Incomplete committed idempotency record")
    return None, MeteredResponse.model_validate(prior.response_body)
