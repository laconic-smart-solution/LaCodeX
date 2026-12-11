"""Application container: builds and owns long-lived components (dependency injection root)."""

from __future__ import annotations

import asyncio
import logging
import uuid
from dataclasses import dataclass, field

import httpx

from app.claude.client import AgentClientFactory, SdkAgentClientFactory
from app.claude.computer import ComputerBridge
from app.claude.events import ClaudeEventService
from app.claude.permissions import ClaudePermissionService, ToolPolicy
from app.claude.runner import RunnerDeps
from app.claude.runtime import ClaudeRuntimeService
from app.core.config import Settings
from app.core.redis import Broker, RedisBroker
from app.database.session import Database
from app.github.service import GitHubAppClient
from app.litellm.gateway import LiteLLMGateway, ModelGateway
from app.runtime.policy import get_command_policy
from app.runtime.provider import RuntimeProvider, build_runtime_provider
from app.security.auth import AuthProvider, build_auth_provider
from app.security.secrets import EncryptedFileSecretStore, SecretStore
from app.terminal.service import TerminalManager

log = logging.getLogger(__name__)


@dataclass
class Container:
    settings: Settings
    database: Database
    broker: Broker
    secrets: SecretStore
    auth: AuthProvider
    runtime: RuntimeProvider
    gateway: ModelGateway
    events: ClaudeEventService
    tool_policy: ToolPolicy
    permissions: ClaudePermissionService
    runtime_service: ClaudeRuntimeService
    terminal: TerminalManager
    github: GitHubAppClient
    computer: ComputerBridge
    llm_http_client: httpx.AsyncClient
    _llm_semaphores: dict[uuid.UUID, asyncio.Semaphore] = field(default_factory=dict)

    def llm_semaphore_for(self, user_id: uuid.UUID) -> asyncio.Semaphore:
        sem = self._llm_semaphores.get(user_id)
        if sem is None:
            sem = asyncio.Semaphore(self.settings.llm_proxy_max_concurrent_per_user)
            self._llm_semaphores[user_id] = sem
        return sem

    @classmethod
    def build(cls, settings: Settings, *, broker: Broker | None = None, gateway: ModelGateway | None = None,
              client_factory: AgentClientFactory | None = None, secrets: SecretStore | None = None,
              runtime: RuntimeProvider | None = None, github: GitHubAppClient | None = None,
              llm_transport: httpx.AsyncBaseTransport | None = None) -> Container:
        database = Database(settings)
        broker = broker or RedisBroker(settings)
        secrets = secrets or EncryptedFileSecretStore(
            settings.secrets_dir,
            settings.secrets_encryption_key.get_secret_value() if settings.secrets_encryption_key else None,
        )
        runtime = runtime or build_runtime_provider(settings)
        gateway = gateway or LiteLLMGateway(settings, secrets)
        events = ClaudeEventService(database, broker)
        tool_policy = ToolPolicy(get_command_policy(), allow_web=settings.claude_allow_web_tools)
        permissions = ClaudePermissionService(database, events, tool_policy, settings.claude_approval_timeout_seconds)
        computer = ComputerBridge(broker, settings.claude_approval_timeout_seconds)
        runner_deps = RunnerDeps(settings=settings, database=database, broker=broker, events=events,
                                 permissions=permissions, runtime=runtime, gateway=gateway,
                                 client_factory=client_factory or SdkAgentClientFactory(),
                                 computer=computer)
        runtime_service = ClaudeRuntimeService(runner_deps)
        terminal = TerminalManager(settings, database, runtime, get_command_policy(), tool_policy,
                                   lambda: runtime_service.worker_id)
        llm_http_client = httpx.AsyncClient(
            base_url=settings.litellm_base_url.rstrip("/"),
            timeout=httpx.Timeout(
                connect=15.0,
                read=settings.llm_proxy_timeout_seconds,
                write=30.0,
                pool=15.0,
            ),
            transport=llm_transport,
        )
        return cls(settings=settings, database=database, broker=broker, secrets=secrets,
                   auth=build_auth_provider(settings), runtime=runtime, gateway=gateway, events=events,
                   tool_policy=tool_policy, permissions=permissions, runtime_service=runtime_service,
                   terminal=terminal, github=github or GitHubAppClient(settings), computer=computer,
                   llm_http_client=llm_http_client)

    async def startup(self, *, sweeper: bool = True) -> None:
        self.settings.workspaces_root.mkdir(parents=True, exist_ok=True)
        await self.runtime_service.startup(sweeper=sweeper)
        log.info("container started", extra={"runtime": self.runtime.name,
                                             "isolation": self.runtime.isolation_level,
                                             "auth_mode": self.settings.auth_mode})

    async def shutdown(self) -> None:
        await self.runtime_service.shutdown()
        for closer in (
            getattr(self.gateway, "close", None),
            self.llm_http_client.aclose,
            self.github.close,
            self.broker.close,
        ):
            if closer:
                try:
                    await closer()
                except Exception:
                    log.exception("shutdown error")
        await self.database.dispose()
