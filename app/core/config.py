"""Startup configuration, validated by pydantic-settings.

Source: docs/ENGINEERING_SPEC.md section 2 (the 11 documented variables),
CLAUDE.md section 4 ("the app must refuse a Stripe key that does not start
with sk_test_") and invariant I11 (secrets only via env vars).

Every field below is one row of the section 2 table. Variables that are not
in that table are ignored on purpose (extra="ignore"), so a local .env may
carry extra keys without breaking startup.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field, HttpUrl, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ASYNC_DRIVER_PREFIX = "postgresql+psycopg://"

#: Fields whose value must never reach a log line, a traceback or a repr (I11).
SECRET_FIELDS = frozenset({"database_url", "stripe_secret_key", "stripe_webhook_secret"})
REDACTED = "***redacted***"


class Settings(BaseSettings):
    """The whole app configuration. No secret has a code default (I11)."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
        hide_input_in_errors=True,
    )

    app_env: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"

    database_url: str

    # Money is integer micro-dollars (I1). Required, no invented default.
    pro_price_micro_usd: int = Field(ge=0)
    input_rate_micro_per_million: int = Field(ge=0)
    output_rate_micro_per_million: int = Field(ge=0)

    stripe_secret_key: str
    stripe_webhook_secret: str
    stripe_pro_price_id: str
    stripe_checkout_success_url: HttpUrl = HttpUrl("http://localhost:8000/docs")
    stripe_checkout_cancel_url: HttpUrl = HttpUrl("http://localhost:8000/docs")

    rate_limit_per_minute: int = Field(gt=0)
    idempotency_ttl_hours: int = Field(
        default=24, gt=0,
        validation_alias=AliasChoices("idempotency_ttl_hours", "idepotency_ttl_hours"),
    )

    @property
    def idepotency_ttl_hours(self) -> int:
        """Compatibility with callers using the original misspelling."""
        return self.idempotency_ttl_hours

    def __repr_args__(self):
        """pydantic builds both repr() and str() from this, so masking it here
        keeps an accidental `logger.info(settings)` or an unhandled-exception
        traceback from printing a DSN password or a Stripe key (I11).
        `model_dump()` is deliberately not masked - it is for explicit use only.
        """
        for name, value in super().__repr_args__():
            yield (name, REDACTED if name in SECRET_FIELDS and value else value)

    @field_validator("database_url")
    @classmethod
    def _database_url_is_async_psycopg3(cls, value: str) -> str:
        """Spec section 1/2: async SQLAlchemy URL on psycopg 3."""
        if not value.startswith(ASYNC_DRIVER_PREFIX):
            raise ValueError(
                f"DATABASE_URL must start with {ASYNC_DRIVER_PREFIX!r} (psycopg 3, async)"
            )
        return value

    @field_validator("stripe_secret_key")
    @classmethod
    def _stripe_key_is_test_mode(cls, value: str) -> str:
        """CLAUDE.md section 4: refuse to start on a non-test key."""
        if not value.startswith("sk_test_"):
            raise ValueError("STRIPE_SECRET_KEY must start with 'sk_test_' (test mode only)")
        return value

    # ASSUMPTION: spec section 2 documents the 'whsec_' and 'price_' shapes but
    # only mandates a hard refusal for the secret key. Fail fast on all three so
    # a mis-pasted dashboard value cannot reach runtime. Owner may relax these.
    @field_validator("stripe_webhook_secret")
    @classmethod
    def _webhook_secret_shape(cls, value: str) -> str:
        if not value.startswith("whsec_"):
            raise ValueError("STRIPE_WEBHOOK_SECRET must start with 'whsec_'")
        return value

    @field_validator("stripe_pro_price_id")
    @classmethod
    def _price_id_shape(cls, value: str) -> str:
        if not value.startswith("price_"):
            raise ValueError("STRIPE_PRO_PRICE_ID must start with 'price_'")
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Dependency-injection entry point; cached so validation runs once."""
    return Settings()
