"""Issue, authenticate and revoke tenant credentials."""

import hmac
import logging
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.core.errors import INTERNAL_ERROR, INVALID_API_KEY, NOT_FOUND, AppError
from app.repositories import api_keys
from app.schemas.keys import KeyDetails, KeyInfo, KeyIssued

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Credential:
    tenant_id: UUID
    key_id: UUID


async def issue_key(session: AsyncSession, tenant_id: UUID, label: str = "") -> KeyIssued:
    # A prefix collision must not abort the enclosing registration transaction.
    for _ in range(5):
        prefix, plaintext = security.generate_api_key()
        key_id = await api_keys.insert_key(session, tenant_id, prefix, security.hash_key(plaintext), label)
        if key_id is not None:
            return KeyIssued(id=key_id, prefix=prefix, label=label, status="active", api_key=plaintext)
    raise AppError(500, INTERNAL_ERROR, "Internal server error")


async def create_key(session: AsyncSession, tenant_id: UUID, label: str) -> KeyIssued:
    async with session.begin():
        return await issue_key(session, tenant_id, label)


async def list_keys(session: AsyncSession, tenant_id: UUID, details: bool = False) -> list[KeyInfo]:
    model = KeyDetails if details else KeyInfo
    return [model.model_validate(row) for row in await api_keys.list_keys(session, tenant_id)]


async def revoke_key(session: AsyncSession, tenant_id: UUID, key_id: UUID) -> None:
    async with session.begin():
        if not await api_keys.revoke(session, tenant_id, key_id):
            raise AppError(404, NOT_FOUND, "Key not found")


async def authenticate(session: AsyncSession, presented: str | None) -> Credential:
    invalid = AppError(401, INVALID_API_KEY, "Invalid API key")
    prefix = security.key_prefix(presented or "")
    if presented is None or prefix is None:
        raise invalid

    async with session.begin():
        key = await api_keys.for_authentication(session, prefix)
        expected = key.key_hash if key is not None else "0" * 64
        matches = hmac.compare_digest(security.hash_key(presented), expected)
        if not matches or key is None or key.revoked_at is not None:
            raise invalid
        tenant_id, key_id = key.tenant_id, key.id

    # This timestamp is informational. Roll back a failed touch before the
    # profile service takes ownership of the same request-scoped session.
    try:
        async with session.begin():
            await api_keys.touch(session, tenant_id, key_id)
    except SQLAlchemyError as exc:
        logger.warning("could not update key last-used time", extra={"error": type(exc).__name__})
    return Credential(tenant_id, key_id)
