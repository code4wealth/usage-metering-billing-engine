"""Seed the two plan rows (free, pro) from configuration.

Source: docs/ENGINEERING_SPEC.md section 2 ("Plan rows are seeded by
scripts/seed_plans.py from these values. Free: 1,000 calls, 100,000 tokens,
base fee 0. Pro: 50,000 calls, 5,000,000 tokens, base fee PRO_PRICE_MICRO_USD"),
docs/DATABASE.md "plans" ("Pro price is read from config at seed time - no
invented default"), invariant I1 (integer micro-dollars), I11 (no secrets in
output).

Re-runnable: ON CONFLICT (code) DO UPDATE refreshes limits and rates, so a
changed .env can be applied without hand-editing rows.

Runs on Windows too (decision D-18): the async part goes through
app.db.event_loop.run_async, and the project root is put on sys.path because
`python scripts/seed_plans.py` puts *scripts/* there instead - which made
`import app` fail with ModuleNotFoundError (owner-pasted real output).
"""

from __future__ import annotations

import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.dialects.postgresql import insert as pg_insert  # noqa: E402

from app.core.config import Settings  # noqa: E402
from app.db.engine import build_engine  # noqa: E402
from app.db.event_loop import run_async  # noqa: E402
from app.db.session import build_session_factory  # noqa: E402
from app.models import Plan  # noqa: E402

# Limits are fixed by ENGINEERING_SPEC section 2, not chosen here.
FREE_CALL_LIMIT = 1_000
FREE_TOKEN_LIMIT = 100_000
PRO_CALL_LIMIT = 50_000
PRO_TOKEN_LIMIT = 5_000_000

UPSERT_COLUMNS = (
    "monthly_call_limit",
    "monthly_token_limit",
    "base_price_micro_usd",
    "input_rate_micro_per_million",
    "output_rate_micro_per_million",
    "stripe_price_id",
)


def _rows(settings: Settings) -> list[dict[str, object]]:
    """Resolve the two plan rows against real configuration values.

    Free: base fee 0 and no Stripe price. Pro: base fee PRO_PRICE_MICRO_USD and
    the owner's Stripe test price id (decision D-13). Both plans carry the same
    configured token rates until the owner decides otherwise.
    """
    return [
        {
            "code": "free",
            "monthly_call_limit": FREE_CALL_LIMIT,
            "monthly_token_limit": FREE_TOKEN_LIMIT,
            "base_price_micro_usd": 0,
            "input_rate_micro_per_million": settings.input_rate_micro_per_million,
            "output_rate_micro_per_million": settings.output_rate_micro_per_million,
            "stripe_price_id": None,
        },
        {
            "code": "pro",
            "monthly_call_limit": PRO_CALL_LIMIT,
            "monthly_token_limit": PRO_TOKEN_LIMIT,
            "base_price_micro_usd": settings.pro_price_micro_usd,
            "input_rate_micro_per_million": settings.input_rate_micro_per_million,
            "output_rate_micro_per_million": settings.output_rate_micro_per_million,
            "stripe_price_id": settings.stripe_pro_price_id,
        },
    ]


async def seed(settings: Settings, *, preserve_existing: bool = False) -> list[dict[str, object]]:
    engine = build_engine(settings)
    factory = build_session_factory(engine)
    rows = _rows(settings)
    try:
        async with factory.begin() as session:
            for row in rows:
                statement = pg_insert(Plan).values(**row)
                if preserve_existing:
                    stored = await session.scalar(select(Plan).where(Plan.code == row["code"]))
                    if stored is None:
                        await session.execute(statement.on_conflict_do_nothing(index_elements=["code"]))
                        stored = await session.scalar(select(Plan).where(Plan.code == row["code"]))
                    if any(getattr(stored, key) != row[key] for key in UPSERT_COLUMNS):
                        raise ValueError("Stored plan differs from configuration; use a matching or fresh database")
                else:
                    statement = statement.on_conflict_do_update(
                        index_elements=["code"],
                        set_={key: statement.excluded[key] for key in UPSERT_COLUMNS},
                    )
                    await session.execute(statement)
        return rows
    finally:
        await engine.dispose()


def main() -> int:
    try:
        settings = Settings()
    except Exception as exc:  # noqa: BLE001 - config errors must not leak values
        # The pydantic message can quote the offending value, so print only the
        # exception type and where to look (invariant I11).
        print(f"configuration error: {type(exc).__name__}; check .env against "
              f"docs/ENGINEERING_SPEC.md section 2", file=sys.stderr)
        return 1

    try:
        rows = run_async(seed(settings))
    except Exception as exc:  # noqa: BLE001 - driver errors can embed the DSN
        print(f"database error: {type(exc).__name__}; is metering-db healthy and "
              f"has 'alembic upgrade head' run?", file=sys.stderr)
        return 1

    for row in rows:
        print(
            f"plan {row['code']:<5} calls={row['monthly_call_limit']:<6} "
            f"tokens={row['monthly_token_limit']:<8} "
            f"base_fee_micro_usd={row['base_price_micro_usd']:<9} "
            f"in_rate={row['input_rate_micro_per_million']} "
            f"out_rate={row['output_rate_micro_per_million']} "
            f"stripe_price_id={'(none)' if row['stripe_price_id'] is None else 'set'}"
        )
    print(f"seeded {len(rows)} plan rows (upsert; safe to re-run)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
