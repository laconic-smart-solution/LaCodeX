"""Pay for a workspace plan or a credit top-up through Payni."""

from __future__ import annotations

from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import AliasChoices, BaseModel, Field

from app.api.deps import ContainerDep, CurrentUser, DbDep
from app.billing.checkout import CheckoutService
from app.billing.payni import PayniClient
from app.schemas.common import ERROR_RESPONSES

router = APIRouter(prefix="/billing", tags=["billing"], responses=ERROR_RESPONSES)


class CheckoutIn(BaseModel):
    kind: Literal["plan", "tokens", "credit"]
    plan_id: Literal["personal", "studio", "office"] | None = None
    model_id: Literal["haiku-5-5", "sonnet-5-5", "opus-5-5"] | None = None
    tokens: int | None = Field(default=None, ge=1, le=100_000_000)
    amount: Decimal | None = Field(default=None, ge=1, le=100_000)
    return_url: str | None = None


class CheckoutOut(BaseModel):
    reference: str
    redirect_url: str
    amount: str
    currency: str
    label: str
    status: str


class WebhookIn(BaseModel):
    transaction_id: str | None = Field(
        default=None, validation_alias=AliasChoices("transactionId", "transaction_id", "transId", "trans_id")
    )
    status: str = ""


def _service(container: ContainerDep) -> CheckoutService:
    settings = container.settings
    payni = PayniClient(
        settings.payni_base_url,
        settings.payni_app_id,
        settings.payni_app_secret.get_secret_value(),
    )
    return CheckoutService(container.broker, payni, settings.payni_currency)


@router.post("/checkout", response_model=CheckoutOut, summary="Start a Payni checkout for the signed-in user")
async def start_checkout(
    body: CheckoutIn, request: Request, user: CurrentUser, container: ContainerDep, db: DbDep
) -> CheckoutOut:
    record = await _service(container).start(
        user_id=user.id,
        username=user.username,
        kind=body.kind,
        plan_id=body.plan_id,
        model_id=body.model_id,
        tokens=body.tokens,
        amount=body.amount,
        return_url=body.return_url,
        origin=request.headers.get("origin"),
        db=db,
    )
    return CheckoutOut(
        reference=record["reference"],
        redirect_url=record["redirect_url"],
        amount=record["amount"],
        currency=record["currency"],
        label=record["label"],
        status=record["status"],
    )


@router.get("/checkout/{reference}", response_model=CheckoutOut, summary="Read a checkout, refreshing Payni status")
async def checkout_status(reference: str, user: CurrentUser, container: ContainerDep, db: DbDep) -> CheckoutOut:
    record = await _service(container).status(reference, user.id, db)
    return CheckoutOut(
        reference=record["reference"],
        redirect_url=record["redirect_url"],
        amount=record["amount"],
        currency=record["currency"],
        label=record["label"],
        status=record["status"],
    )


@router.post("/payni/webhook", summary="Payni payment-status callback")
async def payni_webhook(body: WebhookIn, container: ContainerDep, db: DbDep) -> dict[str, str]:
    reference = (body.transaction_id or "").strip()
    if reference:
        await _service(container).apply_webhook(reference, body.status, db)
    return {"status": "ok"}
