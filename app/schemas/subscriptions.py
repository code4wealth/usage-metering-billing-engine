from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class PlanInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    code: str
    monthly_call_limit: int
    monthly_token_limit: int
    base_price_micro_usd: int
    input_rate_micro_per_million: int
    output_rate_micro_per_million: int


class SubscriptionInfo(BaseModel):
    id: UUID
    plan: str
    status: str
    current_period_start: datetime
    current_period_end: datetime


class CheckoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan: Literal["pro"] = "pro"


class CheckoutLink(BaseModel):
    checkout_url: str
