"""Pricing page content. Reading is public, because the pricing site shows it before sign-in."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends

from app.api.deps import CtxDep, DbDep, require
from app.billing.pricing import load_pricing, save_section
from app.models.enums import Permission
from app.models.identity import User
from app.schemas.common import ERROR_RESPONSES
from app.schemas.pricing import PricingContent

router = APIRouter(tags=["pricing"], responses=ERROR_RESPONSES)

# The same permission as manual top-ups: both change what a customer pays.
PricingWriter = Annotated[User, Depends(require(Permission.USERS_WRITE))]


@router.get("/pricing", response_model=PricingContent, summary="Text, plans and prices of the pricing page")
async def pricing(db: DbDep) -> PricingContent:
    return await load_pricing(db)


@router.put("/admin/pricing/{section}", response_model=PricingContent,
            summary="Replace one section of the pricing page")
async def update_pricing(section: Literal["page", "plans", "enterprise", "credit"], body: dict[str, Any],
                         db: DbDep, actor: PricingWriter, ctx: CtxDep) -> PricingContent:
    return await save_section(db, section, body, admin_id=actor.id, context=ctx)
