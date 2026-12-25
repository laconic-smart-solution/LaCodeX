"""Shape of the pricing page content. The same models validate admin edits and serve the public page."""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.billing.catalog import CREDIT_MAX, CREDIT_MIN
from app.billing.currency import CurrencyCode

Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
OptionalLine = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Paragraph = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
PlanId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")]
CreditAmount = Annotated[Decimal, Field(ge=CREDIT_MIN, le=CREDIT_MAX, decimal_places=2, allow_inf_nan=False)]


class _Content(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PageContent(_Content):
    eyebrow: Line
    brand: Line
    headline: Paragraph
    intro: Paragraph
    note: Line
    footer_left: Line
    footer_right: Line
    currency: CurrencyCode = "USD"


class PlanContent(_Content):
    id: PlanId
    level: Line
    # Checkout labels hold 200 characters, including the text around the name.
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    detail: Paragraph
    price: Decimal = Field(ge=0, le=100_000, decimal_places=2, allow_inf_nan=False)
    badge: OptionalLine = ""
    featured: bool = False
    includes_label: Line
    features: list[Line] = Field(min_length=1, max_length=30)
    button_label: Line


class PlansContent(_Content):
    kicker: Line
    title: Line
    description: Paragraph
    duration_days: int = Field(ge=1, le=366)
    selected_plan_id: PlanId | None = None
    plans: list[PlanContent] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def _plan_ids(self) -> PlansContent:
        ids = [plan.id for plan in self.plans]
        if len(set(ids)) != len(ids):
            raise ValueError("Each plan needs its own id.")
        if self.selected_plan_id is not None and self.selected_plan_id not in ids:
            raise ValueError("The preselected plan is not in the list.")
        return self


class EnterpriseContent(_Content):
    kicker: Line
    title: Line
    description: Paragraph
    name: Line
    detail: Paragraph
    features: list[Line] = Field(min_length=1, max_length=30)
    price_label: Line
    price_placeholder: OptionalLine = ""
    note_label: Line
    note_placeholder: OptionalLine = ""
    button_label: Line


class CreditContent(_Content):
    kicker: Line
    title: Line
    description: Paragraph
    card_title: Line
    card_description: Paragraph
    amount_label: Line
    amount_placeholder: OptionalLine = ""
    button_label: Line
    min_amount: CreditAmount
    max_amount: CreditAmount
    summary_label: Line
    pay_label: Line
    quotation_label: Line
    disclaimer: Line

    @model_validator(mode="after")
    def _limits(self) -> CreditContent:
        if self.min_amount > self.max_amount:
            raise ValueError("The smallest top-up cannot be larger than the largest one.")
        return self


class PricingContent(BaseModel):
    page: PageContent
    plans: PlansContent
    enterprise: EnterpriseContent
    credit: CreditContent
