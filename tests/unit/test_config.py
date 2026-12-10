"""Settings validation (docs/ENGINEERING_SPEC.md section 2, CLAUDE.md section 4).

`make_settings` builds every Settings with `_env_file=None`, so these tests read
nothing from the owner's real `.env` (invariant I11).
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

REQUIRED_WITHOUT_DEFAULT = (
    "database_url",
    "pro_price_micro_usd",
    "input_rate_micro_per_million",
    "output_rate_micro_per_million",
    "stripe_secret_key",
    "stripe_webhook_secret",
    "stripe_pro_price_id",
    "rate_limit_per_minute",
)


def test_valid_configuration_is_accepted(make_settings, monkeypatch) -> None:
    monkeypatch.delenv("IDEMPOTENCY_TTL_HOURS", raising=False)
    monkeypatch.delenv("IDEPOTENCY_TTL_HOURS", raising=False)
    settings = make_settings()
    assert settings.pro_price_micro_usd == 49_000_000
    assert settings.input_rate_micro_per_million == 2_500_000
    assert settings.idempotency_ttl_hours == 24


def test_documented_ttl_takes_precedence_over_old_spelling(make_settings, monkeypatch) -> None:
    monkeypatch.delenv("IDEMPOTENCY_TTL_HOURS", raising=False)
    monkeypatch.setenv("IDEPOTENCY_TTL_HOURS", "12")
    assert make_settings().idempotency_ttl_hours == 12
    monkeypatch.setenv("IDEMPOTENCY_TTL_HOURS", "6")
    settings = make_settings()
    assert settings.idempotency_ttl_hours == settings.idepotency_ttl_hours == 6


@pytest.mark.parametrize("value", ["0", "-1", "invalid"])
def test_invalid_ttl_is_rejected_at_startup(make_settings, monkeypatch, value) -> None:
    monkeypatch.setenv("IDEMPOTENCY_TTL_HOURS", value)
    with pytest.raises(ValidationError, match="idempotency_ttl_hours"):
        make_settings()


@pytest.mark.parametrize("missing", REQUIRED_WITHOUT_DEFAULT)
def test_every_documented_variable_is_required(test_values, missing: str, monkeypatch) -> None:
    """No required variable may silently fall back to an invented default."""
    # _env_file=None ignores .env but still reads variables exported for live tests.
    monkeypatch.delenv(missing.upper(), raising=False)
    values = {k: v for k, v in test_values.items() if k != missing}
    from app.core.config import Settings

    with pytest.raises(ValidationError):
        Settings(_env_file=None, **values)


@pytest.mark.parametrize(
    "bad_key", ["sk_live_abc123", "rk_test_abc", "", "SK_TEST_abc", "sk_test"]
)
def test_non_test_stripe_key_is_refused(make_settings, bad_key: str) -> None:
    """CLAUDE.md section 4: refuse to start unless the key is test mode."""
    with pytest.raises(ValidationError, match="sk_test_"):
        make_settings(stripe_secret_key=bad_key)


@pytest.mark.parametrize(
    ("field", "bad", "fragment"),
    [
        ("stripe_webhook_secret", "wh_live_x", "whsec_"),
        ("stripe_pro_price_id", "prod_x", "price_"),
        ("database_url", "postgresql://u:p@localhost/db", "psycopg"),
        ("database_url", "postgresql+psycopg2://u:p@localhost/db", "psycopg"),
        ("database_url", "sqlite+aiosqlite:///./dev.db", "psycopg"),
    ],
)
def test_shape_and_driver_validation(make_settings, field: str, bad: str, fragment: str) -> None:
    """Spec sections 1-2: async psycopg 3 URL only; Stripe ids keep their shape."""
    with pytest.raises(ValidationError, match=fragment):
        make_settings(**{field: bad})


@pytest.mark.parametrize(
    "field",
    ["pro_price_micro_usd", "input_rate_micro_per_million", "output_rate_micro_per_million"],
)
def test_money_and_rates_cannot_be_negative(make_settings, field: str) -> None:
    """Invariant I1: money is a non-negative integer count of micro-dollars."""
    with pytest.raises(ValidationError):
        make_settings(**{field: -1})


def test_money_fields_reject_floats(make_settings) -> None:
    """I1: no float anywhere in a money path, including configuration."""
    with pytest.raises(ValidationError):
        make_settings(pro_price_micro_usd=49.5)


def test_unknown_env_vars_are_ignored_not_fatal(make_settings, test_values) -> None:
    """The owner's .env carries keys spec section 2 does not define yet
    (API_KEY_PREFIX_LABEL, IDEMPOTENCY_CLAIM_TTL_SECONDS,
    IDEMPOTENCY_RETENTION_HOURS, SIGNUP_RATE_LIMIT_PER_HOUR_PER_IP).
    extra="ignore" keeps startup working while those stay undecided."""
    from app.core.config import Settings

    settings = Settings(
        _env_file=None,
        **test_values,
        api_key_prefix_label="whatever",
        signup_rate_limit_per_hour_per_ip=10,
    )
    assert not hasattr(settings, "api_key_prefix_label")


def test_settings_are_immutable(make_settings) -> None:
    """frozen=True: configuration cannot drift at runtime."""
    settings = make_settings()
    with pytest.raises(ValidationError):
        settings.pro_price_micro_usd = 1  # type: ignore[misc]


def test_no_secret_appears_in_the_repr(make_settings) -> None:
    """I11: a repr that leaks a key ends up in a log line or a traceback."""
    settings = make_settings()
    text = repr(settings)
    assert "sk_test_unit_test_dummy" not in text
    assert "whsec_unit_test_dummy" not in text
    assert "metering:test_dummy" not in text


def test_get_settings_reads_the_environment_and_is_cached(monkeypatch, tmp_path) -> None:
    """The lifespan and FastAPI's DI both go through `get_settings()`; `lru_cache`
    means validation runs once per process, so the cache is cleared around it.

    `monkeypatch.chdir(tmp_path)` moves away from the project root so the owner's
    real `.env` cannot leak into the test - the result must depend only on the
    environment variables set here (invariant I11).
    """
    from app.core.config import get_settings

    monkeypatch.chdir(tmp_path)
    get_settings.cache_clear()
    try:
        for key, value in {
            "APP_ENV": "test",
            "LOG_LEVEL": "DEBUG",
            "DATABASE_URL": "postgresql+psycopg://metering:cache_probe@localhost:5432/metering",
            "PRO_PRICE_MICRO_USD": "49000000",
            "INPUT_RATE_MICRO_PER_MILLION": "2500000",
            "OUTPUT_RATE_MICRO_PER_MILLION": "10000000",
            "STRIPE_SECRET_KEY": "sk_test_cache_probe",
            "STRIPE_WEBHOOK_SECRET": "whsec_cache_probe",
            "STRIPE_PRO_PRICE_ID": "price_cache_probe",
            "RATE_LIMIT_PER_MINUTE": "120",
            "IDEMPOTENCY_TTL_HOURS": "6",
        }.items():
            monkeypatch.setenv(key, value)

        first = get_settings()
        assert first.log_level == "DEBUG"
        assert first.idempotency_ttl_hours == 6
        assert get_settings() is first, "cached: one Settings object per process"
    finally:
        get_settings.cache_clear()


def test_get_settings_fails_when_the_environment_is_incomplete(monkeypatch, tmp_path) -> None:
    from app.core.config import get_settings

    monkeypatch.chdir(tmp_path)  # otherwise a real .env would supply the values
    get_settings.cache_clear()
    try:
        for key in (
            "APP_ENV",
            "LOG_LEVEL",
            "DATABASE_URL",
            "PRO_PRICE_MICRO_USD",
            "INPUT_RATE_MICRO_PER_MILLION",
            "OUTPUT_RATE_MICRO_PER_MILLION",
            "STRIPE_SECRET_KEY",
            "STRIPE_WEBHOOK_SECRET",
            "STRIPE_PRO_PRICE_ID",
            "RATE_LIMIT_PER_MINUTE",
        ):
            monkeypatch.delenv(key, raising=False)
        with pytest.raises(ValidationError):
            get_settings()
    finally:
        get_settings.cache_clear()
