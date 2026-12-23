"""Current product version and the next recorded release."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends
from sqlalchemy import select

from app.api.deps import CurrentUser, DbDep, require
from app.models.enums import Permission
from app.models.identity import User
from app.models.releases import AppRelease
from app.releases.version import START_VERSION, next_version
from app.schemas.common import ERROR_RESPONSES
from app.schemas.releases import ReleaseCreate, ReleaseOut

router = APIRouter(prefix="/releases", tags=["releases"], responses=ERROR_RESPONSES)

ReleaseWriter = Annotated[User, Depends(require(Permission.ADMIN_DASHBOARD))]
DEFAULT_TIMEZONE = "Asia/Bangkok"
INITIAL_DEVELOPER = "thanthtooaung-coding"


def _zone(name: str | None) -> str:
    candidate = (name or "").strip() or DEFAULT_TIMEZONE
    try:
        ZoneInfo(candidate)
        return candidate
    except (ZoneInfoNotFoundError, ValueError):
        return DEFAULT_TIMEZONE


async def _latest(db: DbDep) -> AppRelease | None:
    return await db.scalar(select(AppRelease).order_by(AppRelease.version.desc()))


async def ensure_initial_release(db: DbDep) -> AppRelease:
    current = await _latest(db)
    if current:
        return current
    row = AppRelease(
        version=START_VERSION,
        timezone=DEFAULT_TIMEZONE,
        released_at=datetime.now(UTC),
        developer_name=INITIAL_DEVELOPER,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return row


@router.get("/current", response_model=ReleaseOut, summary="Current product release")
async def current_release(_: CurrentUser, db: DbDep) -> AppRelease:
    return await ensure_initial_release(db)


@router.post("/next", response_model=ReleaseOut, summary="Record the next product release")
async def record_next_release(
    body: ReleaseCreate,
    db: DbDep,
    user: ReleaseWriter,
) -> AppRelease:
    current = await ensure_initial_release(db)
    row = AppRelease(
        version=next_version(current.version),
        timezone=_zone(body.timezone),
        released_at=datetime.now(UTC),
        developer_name=(body.developer_name or user.display_name or user.username).strip()[:200],
        git_sha=(body.git_sha or None),
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return row
