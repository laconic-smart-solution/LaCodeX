"""Audit logging. Details are redacted before persistence; prompt contents are never stored."""

from __future__ import annotations

import ipaddress
import logging
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import request_id_var
from app.models import AuditLog
from app.security.redaction import redact

log = logging.getLogger("audit")


@dataclass
class RequestContext:
    ip_address: str | None = None
    user_agent: str | None = None


def _valid_ip(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        return None


async def record_audit(
    db: AsyncSession,
    action: str,
    *,
    actor_id: uuid.UUID | None,
    resource_type: str | None = None,
    resource_id: Any = None,
    status: str = "SUCCESS",
    details: dict[str, Any] | None = None,
    context: RequestContext | None = None,
    actor_type: str = "user",
) -> AuditLog:
    entry = AuditLog(
        actor_id=actor_id,
        actor_type=actor_type,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        status=status,
        ip_address=_valid_ip(context.ip_address) if context else None,
        user_agent=(context.user_agent or "")[:500] if context else None,
        request_id=request_id_var.get(),
        details=redact(details or {}, max_str=500),
    )
    db.add(entry)
    log.info("audit", extra={"action": action, "resource_type": resource_type, "resource_id": entry.resource_id,
                             "actor_id": str(actor_id) if actor_id else None, "status": status})
    return entry
