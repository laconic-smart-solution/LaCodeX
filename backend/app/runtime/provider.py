"""RuntimeProvider abstraction and the local Windows development implementation.

The application never spawns processes directly; it asks a RuntimeProvider.
That keeps the path open to move execution to hardened Linux workers, VMs or
another approved sandbox without touching API or session code.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import shutil
import socket
import subprocess
import sys
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from app.core.config import REPO_ROOT, Settings
from app.core.errors import ServiceUnavailableError
from app.runtime.winjob import CREATE_SUSPENDED, JobObject, resume_process

log = logging.getLogger(__name__)

WORKSPACE_TEMPLATE_DIR = REPO_ROOT / "agent-runtime" / "workspace"


class IsolationLevel(StrEnum):
    NONE = "none"          # processes run as the API service account on the host
    PROCESS = "process"    # OS resource limits only (job objects / cgroups)
    ISOLATED = "isolated"  # dedicated VM / container / hardened worker per workspace


_ISOLATION_RANK = {IsolationLevel.NONE: 0, IsolationLevel.PROCESS: 1, IsolationLevel.ISOLATED: 2}


@dataclass(frozen=True)
class WorkspaceLayout:
    root: Path

    @property
    def projects(self) -> Path:
        return self.root / "projects"

    @property
    def sessions(self) -> Path:
        return self.root / "sessions"

    @property
    def config(self) -> Path:
        return self.root / "config"

    @property
    def claude_config(self) -> Path:
        return self.root / ".claude"

    @property
    def home(self) -> Path:
        return self.root / "home"

    @property
    def tmp(self) -> Path:
        return self.root / "tmp"

    @property
    def trash(self) -> Path:
        return self.root / ".trash"

    def all_dirs(self) -> list[Path]:
        return [self.root, self.projects, self.sessions, self.config, self.claude_config, self.home,
                self.home / "AppData" / "Roaming", self.home / "AppData" / "Local", self.tmp, self.trash]


@dataclass
class ResourceLimits:
    cpu_limit: float
    memory_limit_mb: int
    max_processes: int = 64


@dataclass
class AgentLaunchSpec:
    """What the Claude Agent SDK needs to start Claude Code for a workspace."""

    cwd: Path
    env: dict[str, str]
    cli_path: str | None
    isolation_level: IsolationLevel


@dataclass
class CommandSpec:
    argv: list[str]
    cwd: Path
    env: dict[str, str]
    limits: ResourceLimits
    stdin: bool = True


@dataclass
class ManagedProcess:
    process: asyncio.subprocess.Process
    job: JobObject | None = None
    metadata: dict = field(default_factory=dict)

    @property
    def pid(self) -> int:
        return self.process.pid

    async def kill(self) -> None:
        if self.process.returncode is not None:
            return
        if self.job and self.job.handle:
            self.job.terminate()
        elif sys.platform == "win32":
            await asyncio.to_thread(
                subprocess.run, ["taskkill", "/PID", str(self.process.pid), "/T", "/F"],
                capture_output=True, check=False,
            )
        else:
            self.process.kill()
        try:
            await asyncio.wait_for(self.process.wait(), timeout=10)
        except TimeoutError:
            log.error("process did not exit after kill", extra={"pid": self.process.pid})

    def close(self) -> None:
        if self.job:
            self.job.close()


class RuntimeProvider(ABC):
    name: str
    isolation_level: IsolationLevel

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    # ---- workspace lifecycle -------------------------------------------------
    @abstractmethod
    def layout(self, workspace_slug: str) -> WorkspaceLayout: ...

    @abstractmethod
    async def provision(self, workspace_slug: str) -> WorkspaceLayout: ...

    @abstractmethod
    async def start(self, workspace_slug: str) -> None: ...

    @abstractmethod
    async def stop(self, workspace_slug: str) -> None: ...

    @abstractmethod
    async def storage_used_bytes(self, workspace_slug: str) -> int: ...

    # ---- execution ---------------------------------------------------------------
    @abstractmethod
    def agent_launch_spec(self, layout: WorkspaceLayout, project_dir: Path, gateway_env: dict[str, str]) -> AgentLaunchSpec: ...

    @abstractmethod
    async def spawn_command(self, spec: CommandSpec) -> ManagedProcess: ...

    def worker_info(self) -> dict[str, str]:
        return {"hostname": socket.gethostname(), "provider": self.name, "isolation_level": self.isolation_level}

    def ensure_execution_allowed(self) -> None:
        """Refuse tool/command execution when the deployment demands isolation we cannot give."""
        if self.settings.runtime_require_isolation and _ISOLATION_RANK[self.isolation_level] < _ISOLATION_RANK[IsolationLevel.ISOLATED]:
            raise ServiceUnavailableError(
                "This runtime does not provide the isolation required for execution. "
                "Configure an isolated runtime worker.",
                code="RUNTIME_ISOLATION_REQUIRED",
            )


# Environment variables copied from the host into child processes. Everything
# else (API keys, DB passwords, cloud credentials, the server user's tokens) is dropped.
_ENV_ALLOWLIST = ("SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "PROCESSOR_ARCHITECTURE",
                  "NUMBER_OF_PROCESSORS", "OS", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA",
                  "COMMONPROGRAMFILES", "LANG", "TZ", "PATH")


class LocalRuntimeProvider(RuntimeProvider):
    """Runs agent and terminal processes on the API host (development only).

    Isolation: separate workspace directory, scrubbed environment, per-workspace
    HOME / APPDATA / TEMP / CLAUDE_CONFIG_DIR, and a Windows Job Object with
    memory/CPU/process limits for terminal commands. Processes still run as the
    API service account, so this is NOT a multi-tenant security boundary.
    """

    name = "local"
    isolation_level = IsolationLevel.PROCESS if sys.platform == "win32" else IsolationLevel.NONE

    def layout(self, workspace_slug: str) -> WorkspaceLayout:
        root = Path(os.path.realpath(self.settings.workspaces_root)) / workspace_slug
        return WorkspaceLayout(root)

    async def provision(self, workspace_slug: str) -> WorkspaceLayout:
        layout = self.layout(workspace_slug)

        def _mk() -> None:
            for d in layout.all_dirs():
                d.mkdir(parents=True, exist_ok=True)
            readme = layout.root / "README.md"
            template = WORKSPACE_TEMPLATE_DIR / "README.md"
            if not readme.exists() and template.exists():
                shutil.copyfile(template, readme)

        await asyncio.to_thread(_mk)
        return layout

    async def start(self, workspace_slug: str) -> None:
        # Recovery: re-create any missing directories before use.
        await self.provision(workspace_slug)

    async def stop(self, workspace_slug: str) -> None:
        return None  # processes are owned/stopped by session and terminal managers

    async def storage_used_bytes(self, workspace_slug: str) -> int:
        root = self.layout(workspace_slug).root

        def _walk() -> int:
            total = 0
            for dirpath, _dirnames, filenames in os.walk(root, followlinks=False):
                for f in filenames:
                    try:
                        st = os.lstat(os.path.join(dirpath, f))
                        total += st.st_size
                    except OSError:
                        pass
            return total

        return await asyncio.to_thread(_walk)

    def base_env(self, layout: WorkspaceLayout) -> dict[str, str]:
        env = {k: v for k in _ENV_ALLOWLIST if (v := os.environ.get(k))}
        home = str(layout.home)
        env.update({
            "HOME": home,
            "USERPROFILE": home,
            "APPDATA": str(layout.home / "AppData" / "Roaming"),
            "LOCALAPPDATA": str(layout.home / "AppData" / "Local"),
            "TEMP": str(layout.tmp),
            "TMP": str(layout.tmp),
            "GIT_TERMINAL_PROMPT": "0",
            "PYTHONIOENCODING": "utf-8",
            "NO_COLOR": "1",
        })
        return env

    def agent_launch_spec(self, layout: WorkspaceLayout, project_dir: Path, gateway_env: dict[str, str]) -> AgentLaunchSpec:
        # The Agent SDK starts the CLI with os.environ *merged* with this dict, so
        # every inherited variable that is not explicitly allowed is blanked out:
        # server secrets must never reach the agent or the commands it runs.
        env = {key: "" for key in os.environ if key.upper() not in _ENV_ALLOWLIST}
        env.update(self.base_env(layout))
        env.update({
            # Claude Code state/transcripts live inside the workspace, never the server user's ~/.claude.
            "CLAUDE_CONFIG_DIR": str(layout.claude_config),
            "DISABLE_AUTOUPDATER": "1",
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
            "DISABLE_TELEMETRY": "1",
            "DISABLE_ERROR_REPORTING": "1",
        })
        env.update(gateway_env)
        return AgentLaunchSpec(cwd=project_dir, env=env, cli_path=self.settings.claude_cli_path,
                               isolation_level=self.isolation_level)

    async def spawn_command(self, spec: CommandSpec) -> ManagedProcess:
        kwargs: dict = {}
        if sys.platform == "win32":
            # Suspended until it is inside the Job Object: nothing runs outside the limits.
            kwargs["creationflags"] = (subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
                                       | CREATE_SUSPENDED)
        proc = await asyncio.create_subprocess_exec(
            *spec.argv,
            cwd=str(spec.cwd),
            env=spec.env,
            stdin=asyncio.subprocess.PIPE if spec.stdin else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            **kwargs,
        )
        job = JobObject(spec.limits.memory_limit_mb, spec.limits.cpu_limit, spec.limits.max_processes)
        assigned = job.assign(proc.pid)
        if sys.platform == "win32":
            if not assigned or not resume_process(proc.pid):
                # Fail closed: never let a command run without its limits.
                with contextlib.suppress(ProcessLookupError):
                    proc.kill()
                await proc.wait()
                job.close()
                raise ServiceUnavailableError("Could not apply resource limits to the command",
                                              code="RUNTIME_LIMITS_FAILED")
        return ManagedProcess(proc, job, {"job_assigned": assigned})


def build_runtime_provider(settings: Settings) -> RuntimeProvider:
    if settings.runtime_provider == "local":
        return LocalRuntimeProvider(settings)
    raise ValueError(f"Unknown runtime provider {settings.runtime_provider}")
