from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from pydantic import AwareDatetime

from app.api.deps import CurrentTenant, Session
from app.schemas.reports import AuditPage, BillingSummary, CurrentUsage, HistoryPage, StatementInfo, UsageOverview
from app.services import reporting

router = APIRouter(tags=["reports"])


@router.get("/usage")
async def usage(caller: CurrentTenant, session: Session, request: Request, overview: bool = False) -> UsageOverview | CurrentUsage:
    rate = request.app.state.settings.rate_limit_per_minute if overview else None
    return await reporting.current_usage(session, caller, overview_rate=rate)


@router.get("/usage/history")
async def history(caller: CurrentTenant, session: Session, limit: Annotated[int, Query(ge=1, le=100)] = 20,
                  cursor: Annotated[str | None, Query(max_length=256)] = None,
                  start: Annotated[AwareDatetime | None, Query(alias="from")] = None,
                  end: Annotated[AwareDatetime | None, Query(alias="to")] = None, audit: bool = False,
                  prefix: Annotated[str, Query(max_length=128, pattern=r"^[^\x00]*$")] = "",
                  status: Literal["succeeded", "failed"] | None = None) -> AuditPage | HistoryPage:
    return await reporting.history(session, caller, limit, cursor, start, end, audit, prefix, status)


@router.get("/billing/invoices")
async def invoices(caller: CurrentTenant, session: Session) -> list[StatementInfo]:
    return await reporting.invoices(session, caller)


@router.get("/billing/summary")
async def summary(caller: CurrentTenant, session: Session) -> BillingSummary:
    return await reporting.summary(session, caller)
