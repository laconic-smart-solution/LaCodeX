from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.api.deps import CurrentUser, UsageServiceDep
from app.billing.credits import credit_balance, credit_status
from app.schemas.common import ERROR_RESPONSES, ORMModel, Page
from app.usage.service import day_start, month_start

router = APIRouter(prefix="/usage", tags=["usage"], responses=ERROR_RESPONSES)


class UsageRecordOut(ORMModel):
    id: uuid.UUID
    session_id: uuid.UUID | None
    project_id: uuid.UUID | None
    workspace_id: uuid.UUID | None
    model: str
    input_tokens: int
    output_tokens: int
    cache_read_tokens: int
    cache_creation_tokens: int
    api_requests: int
    estimated_cost_usd: Decimal
    provider_cost_usd: Decimal | None
    cost_source: str
    request_status: str
    occurred_at: datetime


class UsageSummary(BaseModel):
    credit_balance_usd: str
    today: dict
    month_to_date: dict
    budget: dict
    daily: list[dict]
    cost_note: str = ("Token counts are reported by the provider. Costs are estimates computed from list prices "
                      "(cost_source) and may differ from invoiced amounts.")


class CreditOut(BaseModel):
    credit_balance_usd: str
    exhausted: bool


@router.get("/credit", response_model=CreditOut, summary="My credit balance and whether it has run out")
async def my_credit(user: CurrentUser, usage: UsageServiceDep) -> CreditOut:
    credit = await credit_status(usage.db, user.id)
    return CreditOut(credit_balance_usd=str(credit.balance), exhausted=credit.exhausted)


@router.get("/me", response_model=UsageSummary, summary="My usage today / this month, and budget status")
async def my_usage(user: CurrentUser, usage: UsageServiceDep, days: int = Query(30, ge=1, le=366)) -> UsageSummary:
    return UsageSummary(
        credit_balance_usd=str(await credit_balance(usage.db, user.id)),
        today=(await usage.totals(user_id=user.id, since=day_start())).as_dict(),
        month_to_date=(await usage.totals(user_id=user.id, since=month_start())).as_dict(),
        budget=await usage.budget_status(user),
        daily=await usage.daily(user_id=user.id, days=days),
    )


@router.get("/history", response_model=Page[UsageRecordOut], summary="My usage records")
async def usage_history(user: CurrentUser, usage: UsageServiceDep, since: datetime | None = None,
                        until: datetime | None = None, session_id: uuid.UUID | None = None,
                        limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)) -> Page[UsageRecordOut]:
    rows, total = await usage.history(user_id=user.id, since=since, until=until, session_id=session_id,
                                      limit=limit, offset=offset)
    return Page(items=[UsageRecordOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)
