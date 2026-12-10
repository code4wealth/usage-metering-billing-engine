from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.usage import UsageTotals


class CurrentUsage(UsageTotals):
    period_start: date
    period_end: date


class DailyUsage(BaseModel):
    day: date
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_micro_usd: int = 0


class UsageOverview(CurrentUsage):
    input_tokens: int
    output_tokens: int
    last_seven_days: list[DailyUsage]
    month_days: list[DailyUsage]
    rate_limit_per_minute: int


class LedgerEntry(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    request_id: UUID
    endpoint: str
    requested_at: datetime
    call_count: int
    input_tokens: int
    output_tokens: int
    total_tokens: int
    cost_micro_usd: int
    status: str


class HistoryPage(BaseModel):
    items: list[LedgerEntry]
    next_cursor: str | None


class AuditEntry(LedgerEntry):
    tenant_id: UUID
    api_key_prefix: str
    idempotency_key: str | None
    input_rate_micro_per_million: int | None
    output_rate_micro_per_million: int | None


class AuditPage(HistoryPage):
    items: list[AuditEntry]
    counts: dict[str, int]


class PaymentInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    provider_invoice_id: UUID | None
    amount_micro_usd: int
    status: str
    paid_at: datetime | None


class ReceiptInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    stripe_invoice_id: str
    status: str
    amount_due_micro_usd: int
    amount_paid_micro_usd: int


class StatementInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    plan: str
    ledger_cost_micro_usd: int
    period_start: date
    period_end: date
    status: str
    legacy_total: bool
    usage_cost_micro_usd: int
    base_fee_micro_usd: int
    total_micro_usd: int
    receipts: list[ReceiptInfo] = Field(default_factory=list)
    payments: list[PaymentInfo] = Field(default_factory=list)


class BillingSummary(BaseModel):
    plan: str
    statement_plan: str
    status: str
    period_start: date
    period_end: date
    usage_cost_micro_usd: int
    base_fee_micro_usd: int
