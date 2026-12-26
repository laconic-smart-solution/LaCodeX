from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.common import ORMModel

PermissionModeIn = Literal["default", "acceptEdits", "plan", "auto"]
SessionLocationIn = Literal["server", "local"]


class SessionCreate(BaseModel):
    project_id: uuid.UUID | None = None
    location: SessionLocationIn = "server"
    local_folder: str | None = Field(default=None, max_length=1024)
    device_id: uuid.UUID | None = None
    title: str | None = Field(default=None, max_length=300)
    model: str | None = Field(default=None, description="One of the configured allowed Claude models")
    permission_mode: PermissionModeIn = Field(
        default="default",
        description="default: ask before terminal commands; other tools are auto-approved; "
        "acceptEdits: auto-approve file edits inside the project; plan: read-only planning. "
        "auto: approve everything automatically, for On this computer sessions only. "
        "bypassPermissions is never accepted.",
    )
    initial_prompt: str | None = Field(default=None, max_length=100_000)

    @model_validator(mode="after")
    def _validate_location_fields(self) -> SessionCreate:
        if self.location == "server" and self.project_id is None:
            raise ValueError("project_id is required for server sessions")
        if self.location == "server" and self.permission_mode == "auto":
            raise ValueError("Auto mode is only available for On this computer sessions")
        if self.location == "local":
            if not self.local_folder or not self.local_folder.strip():
                raise ValueError("local_folder is required for local sessions")
            if self.device_id is None:
                raise ValueError("device_id is required for local sessions")
        return self


class SessionUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    permission_mode: PermissionModeIn | None = None
    model: str | None = Field(default=None, description="One of the configured allowed Claude models; used from the next message")
    project_id: uuid.UUID | None = None


class SessionOut(ORMModel):
    id: uuid.UUID
    user_id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID | None
    location: str = "server"
    local_folder: str | None = None
    device_id: uuid.UUID | None = None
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


class SessionFork(BaseModel):
    event_id: str = Field(min_length=1, max_length=128, description="Last message to keep: a user or assistant message")
    title: str | None = Field(default=None, min_length=1, max_length=300)


class ForkPoint(BaseModel):
    """Where to cut Claude Code's transcript. The desktop app uses it for On this computer sessions."""

    role: Literal["user", "assistant"]
    message_id: str | None = None
    text: str | None = None
    # Which one, when the same text or message id appears more than once.
    occurrence: int = 0
    # First reply to a prompt whose stored text is not the original text.
    reply_id: str | None = None


class SessionForkOut(SessionOut):
    fork_point: ForkPoint


class LocalEventIn(BaseModel):
    client_event_id: str | None = Field(default=None, max_length=128)
    type: str = Field(min_length=1, max_length=50)
    data: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime | None = None


class LocalEventBatchIn(BaseModel):
    events: list[LocalEventIn] = Field(min_length=1, max_length=100)


class LocalEventBatchOut(BaseModel):
    accepted: int
    skipped_duplicates: int
    last_sequence: int


class MessageCreate(BaseModel):
    content: str = Field(default="", max_length=100_000)
    attachments: list[str] = Field(default_factory=list, max_length=10,
                                   description="Project paths of files uploaded under .laconic/attachments")

    @model_validator(mode="after")
    def _not_empty(self) -> MessageCreate:
        if not self.content and not self.attachments:
            raise ValueError("Send a message or attach a file")
        return self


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

    ``sequence`` is null for ephemeral events (``text_delta``, ``thinking_delta``) that are streamed
    live but not persisted/replayed.
    """

    event_id: uuid.UUID
    session_id: uuid.UUID
    sequence: int | None
    type: str
    data: dict[str, Any]
    created_at: datetime
    ephemeral: bool = False
