"""plans - Free and Pro definitions. Limits and rates live here, not in code.

Source: docs/DATABASE.md "plans" (CHECK limits >= 0, prices >= 0; Free base
price is 0; Pro price is read from config at seed time) and the ER diagram.
Seeded by scripts/seed_plans.py; invariant I1 (integer micro-dollars).
"""

from __future__ import annotations

from sqlalchemy import BigInteger, CheckConstraint, Integer, SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import MICRO_USD, Base


class Plan(Base):
    __tablename__ = "plans"
    __table_args__ = (
        CheckConstraint(
            "monthly_call_limit >= 0 AND monthly_token_limit >= 0",
            name="limits_non_negative",
        ),
        CheckConstraint(
            "base_price_micro_usd >= 0 "
            "AND input_rate_micro_per_million >= 0 "
            "AND output_rate_micro_per_million >= 0",
            name="prices_non_negative",
        ),
    )

    # SMALLINT PK per the ER diagram (only two rows ever exist).
    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    monthly_call_limit: Mapped[int] = mapped_column(Integer, nullable=False)
    monthly_token_limit: Mapped[int] = mapped_column(BigInteger, nullable=False)
    base_price_micro_usd: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    input_rate_micro_per_million: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    output_rate_micro_per_million: Mapped[int] = mapped_column(MICRO_USD, nullable=False)
    # NULL for Free; the owner's Stripe test price for Pro (decision D-13).
    stripe_price_id: Mapped[str | None] = mapped_column(Text, nullable=True)
