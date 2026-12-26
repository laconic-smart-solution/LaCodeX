"""Pricing page content: stored in the database, edited by admins, and charged at checkout."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ValidationError
from sqlalchemy import Connection, func, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.errors import ValidationFailedError
from app.models.pricing import PricingSection
from app.schemas.pricing import (
    CreditContent,
    EnterpriseContent,
    PageContent,
    PlansContent,
    PricingContent,
)

SECTIONS: dict[str, type[BaseModel]] = {
    "page": PageContent,
    "plans": PlansContent,
    "enterprise": EnterpriseContent,
    "credit": CreditContent,
}

# First content of each section. Written once when the table is created; after
# that the database is the source and admins edit it from the Plans page.
DEFAULTS: dict[str, dict[str, Any]] = {
    "page": {
        "eyebrow": "AI Workspace",
        "brand": "V Ai",
        "headline": "Simple and flexible\nworkspace options for you",
        "intro": ("Whether you're working independently, building with a team, or managing an organisation, "
                  "find the right workspace and credits for the way you work."),
        "note": "Transparent pricing · Flexible credits · Built for teams",
        "footer_left": "© 2026 V Ai",
        "footer_right": "Simple pricing. Flexible workspaces.",
        "currency": "USD",
    },
    "plans": {
        "kicker": "01 / Workspace plans",
        "title": "Choose your workspace",
        "description": "Select a 30-day plan that matches how you work.",
        "duration_days": 30,
        "selected_plan_id": "studio",
        "plans": [
            {
                "id": "personal", "level": "LEVEL 1", "name": "Personal",
                "detail": "One person, in their own workspace.", "price": "40", "badge": "", "featured": False,
                "includes_label": "What's included",
                "features": [
                    "Claude Haiku 5.5 and Claude Sonnet 5.5",
                    "We will save 3 of your session",
                    "Editor and terminal",
                    "Git in the project",
                    "Approval before a change is applied",
                    "2 GB of storage in memory",
                    "Coding on this computer",
                ],
                "button_label": "Choose Personal",
            },
            {
                "id": "studio", "level": "LEVEL 2", "name": "Studio",
                "detail": "Daily work on this computer.", "price": "70", "badge": "Most popular", "featured": False,
                "includes_label": "Everything in Personal, plus",
                "features": [
                    "Claude Opus 5.5",
                    "Coding on this computer",
                    "MCP servers you add",
                    "A record of use",
                ],
                "button_label": "Choose Studio",
            },
            {
                "id": "office", "level": "LEVEL 3", "name": "Office",
                "detail": "A group, with administration.", "price": "100", "badge": "Best value", "featured": True,
                "includes_label": "Everything in Studio, plus",
                "features": [
                    "Haiku 5.5, Sonnet 5.5, and Opus 5.5 for the organisation",
                    "Users and departments",
                    "Every workspace",
                    "Backups and restore",
                    "Storage, CPU, and memory limits",
                    "Usage for the organisation",
                    "An audit log",
                ],
                "button_label": "Choose Office",
            },
        ],
    },
    "enterprise": {
        "kicker": "02 / Tailored for your organisation",
        "title": "Need something more specific?",
        "description": "Build an Enterprise quotation around your organisation's requirements.",
        "name": "Enterprise",
        "detail": "A tailored quotation for your organisation. Everything in Office, plus:",
        "features": [
            "Limits set for the organisation",
            "A price agreed for that group",
            "One line you add to this quotation",
            "A quotation prepared around your needs",
        ],
        "price_label": "Agreed price, USD",
        "price_placeholder": "e.g. 1200",
        "note_label": "A line for this quotation",
        "note_placeholder": "Describe the agreed scope or requirements...",
        "button_label": "Choose Enterprise",
    },
    "credit": {
        "kicker": "03 / Flexible usage",
        "title": "Top up Credit",
        "description": "Type the credit amount you want. A plan is not included.",
        "card_title": "Top up Credit",
        "card_description": "Enter the amount in USD.",
        "amount_label": "Credit amount, USD",
        "amount_placeholder": "Enter amount",
        "button_label": "Top up",
        "min_amount": "0.01",
        "max_amount": "100000",
        "summary_label": "Quotation summary",
        "pay_label": "Pay with Payni",
        "quotation_label": "Generate quotation",
        "disclaimer": "This is not a tax invoice.",
    },
}


def seed_pricing(connection: Connection) -> None:
    """Insert the sections that are missing. Never overwrites what an admin saved."""
    table = PricingSection.__table__
    for section, content in DEFAULTS.items():
        found = connection.execute(
            select(func.count()).select_from(table).where(table.c.section == section)
        ).scalar_one()
        if not found:
            connection.execute(insert(table).values(section=section, content=content))


def _new_name(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _new_name(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_new_name(item) for item in value]
    if not isinstance(value, str):
        return value
    # The small heading sits right above the brand, so it should not repeat it.
    if value == "Laconic AI Workspace":
        return "AI Workspace"
    for old in ("Laconic · AI Workspace", "Laconic AI Workspace", "Laconic AI", "Laconic"):
        value = value.replace(old, "V Ai")
    return value


def rename_brand(connection: Connection) -> None:
    """Replace the old product name in saved sections. Everything else an admin wrote stays."""
    table = PricingSection.__table__
    for section, content in connection.execute(select(table.c.section, table.c.content)).all():
        renamed = _new_name(content)
        if renamed != content:
            connection.execute(update(table).where(table.c.section == section).values(content=renamed))


async def load_pricing(db: AsyncSession | None) -> PricingContent:
    stored: dict[str, Any] = {}
    if db is not None:
        rows = await db.execute(select(PricingSection.section, PricingSection.content))
        stored = {section: content for section, content in rows.all()}
    return PricingContent.model_validate({**DEFAULTS, **{k: v for k, v in stored.items() if k in SECTIONS}})


async def save_section(
    db: AsyncSession, section: str, content: dict[str, Any], *,
    admin_id: uuid.UUID, context: RequestContext | None = None,
) -> PricingContent:
    try:
        value = SECTIONS[section].model_validate(content)
    except ValidationError as exc:
        errors = [{"loc": list(e["loc"]), "msg": e["msg"].removeprefix("Value error, ")} for e in exc.errors()]
        where = " → ".join(str(p + 1) if isinstance(p, int) else p.replace("_", " ") for p in errors[0]["loc"])
        message = f"{where}: {errors[0]['msg']}" if where else errors[0]["msg"]
        raise ValidationFailedError(message, details=errors) from exc
    saved = value.model_dump(mode="json")
    row = await db.get(PricingSection, section)
    if row is None:
        db.add(PricingSection(section=section, content=saved, updated_by=admin_id))
    else:
        row.content = saved
        row.updated_by = admin_id
    details: dict[str, Any] = {"section": section}
    if isinstance(value, PlansContent):
        details["prices"] = {plan.id: str(plan.price) for plan in value.plans}
    await record_audit(db, "pricing.update", actor_id=admin_id, resource_type="pricing",
                       resource_id=section, details=details, context=context)
    await db.flush()
    return await load_pricing(db)


def plan_charge(content: PlansContent, plan_id: str) -> tuple[str, Decimal]:
    plan = next((p for p in content.plans if p.id == plan_id), None)
    if plan is None:
        raise ValueError("Choose one of the plans on the pricing page.")
    if plan.price <= 0:
        raise ValueError("This plan has no price to pay.")
    return f"{plan.name} workspace, {content.duration_days} days", plan.price.quantize(Decimal("0.01"))


def check_credit_limits(content: CreditContent, amount: Decimal, currency: str = "USD") -> None:
    if not content.min_amount <= amount <= content.max_amount:
        raise ValueError(
            f"Enter a credit amount from {content.min_amount:,} to {content.max_amount:,} {currency}."
        )
