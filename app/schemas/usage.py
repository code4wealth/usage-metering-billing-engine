from typing import Annotated, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class TokenCounts(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input_tokens: Annotated[int, Field(strict=True, ge=0, le=1_000_000)]
    output_tokens: Annotated[int, Field(strict=True, ge=0, le=1_000_000)]

    @model_validator(mode="after")
    def nonempty(self) -> Self:
        if self.total == 0:
            raise ValueError("At least one token is required")
        return self

    @property
    def total(self) -> int:
        return self.input_tokens + self.output_tokens


class UsageTotals(BaseModel):
    api_calls_used: int
    api_calls_limit: int
    tokens_used: int
    tokens_limit: int


class MeteredResponse(BaseModel):
    request_id: UUID
    total_tokens: int
    cost_micro_usd: int
    usage: UsageTotals
