"""Command classification policy shared by the agent's shell tools and the terminal."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from enum import StrEnum
from functools import lru_cache
from pathlib import Path

from app.core.config import REPO_ROOT

DEFAULT_POLICY_FILE = REPO_ROOT / "agent-runtime" / "policies" / "command-policy.json"
_SEGMENT_SPLIT = re.compile(r"\|\||&&|[;|&\n\r]")
_SUBSTITUTION = re.compile(r"\$\(|`|<\(|>\(")
_REDIRECT = re.compile(r"(^|[^0-9&])>{1,2}(?!&)")


class CommandRisk(StrEnum):
    SAFE = "safe"            # read-only / build / test commands
    NORMAL = "normal"        # needs approval unless session policy auto-approves
    DESTRUCTIVE = "destructive"  # always requires explicit human approval
    DENIED = "denied"        # never executed


@dataclass(frozen=True)
class CommandDecision:
    risk: CommandRisk
    reason: str
    matched: str | None = None


class CommandPolicy:
    def __init__(self, deny: list[str], destructive: list[str], safe: list[str], terminal_executables: list[str]):
        self.deny = [re.compile(p, re.I) for p in deny]
        self.destructive = [re.compile(p, re.I) for p in destructive]
        self.safe = [re.compile(p, re.I) for p in safe]
        self.terminal_executables = {e.lower() for e in terminal_executables}

    @classmethod
    def load(cls, path: Path = DEFAULT_POLICY_FILE) -> CommandPolicy:
        data = json.loads(path.read_text(encoding="utf-8"))
        return cls(data["deny"], data["destructive"], data["safe"], data.get("terminal_executables", []))

    @staticmethod
    def segments(command: str) -> list[str]:
        return [s.strip() for s in _SEGMENT_SPLIT.split(command) if s.strip()]

    def classify(self, command: str) -> CommandDecision:
        command = command.strip()
        if not command:
            return CommandDecision(CommandRisk.DENIED, "Empty command")
        for pattern in self.deny:
            if pattern.search(command):
                return CommandDecision(CommandRisk.DENIED, "Command matches a blocked pattern", pattern.pattern)
        segments = self.segments(command)
        for seg in segments:
            for pattern in self.destructive:
                if pattern.search(seg):
                    return CommandDecision(
                        CommandRisk.DESTRUCTIVE, "Command may modify or delete data", pattern.pattern
                    )
        if _SUBSTITUTION.search(command):
            return CommandDecision(CommandRisk.NORMAL, "Command uses shell substitution")
        if _REDIRECT.search(command):
            return CommandDecision(CommandRisk.NORMAL, "Command redirects output to a file")
        if segments and all(any(p.search(seg) for p in self.safe) for seg in segments):
            return CommandDecision(CommandRisk.SAFE, "Read-only, build or test command")
        return CommandDecision(CommandRisk.NORMAL, "Command requires approval")

    def executable_allowed(self, executable: str) -> bool:
        name = Path(executable).name.lower()
        for suffix in (".exe", ".cmd", ".bat"):
            if name.endswith(suffix):
                name = name[: -len(suffix)]
        return name in self.terminal_executables


@lru_cache
def get_command_policy() -> CommandPolicy:
    return CommandPolicy.load()
