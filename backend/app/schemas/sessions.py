from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel

PermissionModeIn = Literal["default", "acceptEdits", "plan"]


class SessionCreate(BaseModel):
    project_id: uuid.UUID
    title: str | None = Field(default=None, max_length=300)
    model: str | None = Field(default=None, description="One of the configured allowed Claude models")
    permission_mode: PermissionModeIn = Field(
        default="default",
        description="default: ask before edits and non-safe commands; acceptEdits: auto-approve file edits "
        "inside the project; plan: read-only planning. bypassPermissions is never accepted.",
    )
    initial_prompt: str | None = Field(default=None, max_length=100_000)


class SessionUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    permission_mode: PermissionModeIn | None = None


class SessionOut(ORMModel):
    id: uuid.UUID
    user_id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID
    title: str
    status: str
    model: str
    permission_mode: str
    last_sequence: int
    turn_count: int
    total_input_tokens: int
    total_output_tokens: int
    estimated_cost_usd: Decimal
    error_message: str | None
    resumable: bool = False
    started_at: datetime | None
    ended_at: datetime | None
    last_activity_at: datetime | None
    created_at: datetime
    updated_at: datetime


class MessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=100_000)


class MessageAccepted(BaseModel):
    session_id: uuid.UUID
    command_id: uuid.UUID
    status: str


class ApprovalDecision(BaseModel):
    decision: Literal["approve", "deny"]
    message: str | None = Field(default=None, max_length=2000)


class ApprovalOut(ORMModel):
    id: uuid.UUID
    session_id: uuid.UUID
    tool_name: str
    tool_use_id: str | None
    tool_input: dict[str, Any]
    risk_level: str
    reason: str | None
    status: str
    decided_by: uuid.UUID | None
    decided_at: datetime | None
    decision_message: str | None
    expires_at: datetime
    created_at: datetime


class SessionEventOut(BaseModel):
    """Stable event envelope delivered over REST and WebSocket.

    ``sequence`` is null for ephemeral events (``text_delta``) that are streamed
    live but not persisted/replayed.
    """

    event_id: uuid.UUID
    session_id: uuid.UUID
    sequence: int | None
    type: str
    data: dict[str, Any]
    created_at: datetime
    ephemeral: bool = False
