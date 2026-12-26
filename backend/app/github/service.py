"""GitHub App integration and local git operations.

* Authentication is a GitHub App: a short-lived JWT signed with the App's
  private key is exchanged for installation tokens (1h). Tokens are kept in
  memory only; the database stores the installation id and a reference to
  the private key, never a token.
* Installations are registered by administrators (org-level). Developers can
  link any repository of a registered installation to one of their projects.
* git runs as a subprocess with explicit argv (no shell). Credentials are
  passed through ``GIT_CONFIG_*`` environment variables, never on the command
  line or in ``.git/config``.
"""

from __future__ import annotations

import asyncio
import base64
import os
import re
import subprocess
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.config import Settings
from app.core.errors import (
    AppError,
    ConflictError,
    NotFoundError,
    PermissionDeniedError,
    ServiceUnavailableError,
    ValidationFailedError,
)
from app.models import ApiIdentity, Project, Repository, User
from app.models.enums import IdentityKind

_BRANCH_RE = re.compile(r"^(?!/|.*(\.\.|//|@\{|\\))[A-Za-z0-9._/-]{1,200}(?<![./])$")
GIT_TIMEOUT = 300


class GitHubAppClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.settings = settings
        self._client = httpx.AsyncClient(base_url=settings.github_api_url, timeout=20, transport=transport,
                                         headers={"Accept": "application/vnd.github+json",
                                                  "X-GitHub-Api-Version": "2022-11-28"})
        self._tokens: dict[str, tuple[str, float]] = {}

    @property
    def configured(self) -> bool:
        return bool(self.settings.github_app_id and self.settings.github_app_private_key_path)

    def _app_jwt(self) -> str:
        if not self.configured:
            raise ServiceUnavailableError("GitHub App is not configured", code="GITHUB_NOT_CONFIGURED")
        key = Path(self.settings.github_app_private_key_path).read_text(encoding="utf-8")  # type: ignore[arg-type]
        now = int(time.time())
        return jwt.encode({"iat": now - 60, "exp": now + 540, "iss": str(self.settings.github_app_id)}, key,
                          algorithm="RS256")

    async def _request(self, method: str, url: str, token: str, **kwargs: Any) -> Any:
        try:
            r = await self._client.request(method, url, headers={"Authorization": f"Bearer {token}"}, **kwargs)
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError("GitHub is unavailable", code="GITHUB_UNAVAILABLE") from exc
        if r.status_code == 404:
            raise NotFoundError("GitHub resource not found")
        if r.status_code in (401, 403):
            raise PermissionDeniedError("GitHub denied access", code="GITHUB_FORBIDDEN")
        if r.status_code == 422:
            raise ValidationFailedError("GitHub rejected the request", details=r.json().get("errors"))
        if r.status_code >= 400:
            raise ServiceUnavailableError(f"GitHub error {r.status_code}", code="GITHUB_ERROR")
        return r.json() if r.content else None

    async def installation(self, installation_id: str) -> dict[str, Any]:
        return await self._request("GET", f"/app/installations/{installation_id}", self._app_jwt())

    async def installation_token(self, installation_id: str) -> str:
        cached = self._tokens.get(installation_id)
        if cached and cached[1] > time.time() + 300:
            return cached[0]
        data = await self._request("POST", f"/app/installations/{installation_id}/access_tokens", self._app_jwt())
        token = data["token"]
        self._tokens[installation_id] = (token, time.time() + 3300)
        return token

    async def list_repositories(self, installation_id: str, page: int = 1) -> list[dict[str, Any]]:
        token = await self.installation_token(installation_id)
        data = await self._request("GET", "/installation/repositories", token, params={"per_page": 100, "page": page})
        return data.get("repositories", [])

    async def get_repository(self, installation_id: str, full_name: str) -> dict[str, Any]:
        token = await self.installation_token(installation_id)
        return await self._request("GET", f"/repos/{full_name}", token)

    async def list_branches(self, installation_id: str, full_name: str) -> list[dict[str, Any]]:
        token = await self.installation_token(installation_id)
        return await self._request("GET", f"/repos/{full_name}/branches", token, params={"per_page": 100})

    async def create_pull_request(self, installation_id: str, full_name: str, payload: dict[str, Any]) -> dict[str, Any]:
        token = await self.installation_token(installation_id)
        return await self._request("POST", f"/repos/{full_name}/pulls", token, json=payload)

    async def close(self) -> None:
        await self._client.aclose()


@dataclass
class GitResult:
    code: int
    stdout: str
    stderr: str


def _auth_env(token: str | None) -> dict[str, str]:
    if not token:
        return {}
    basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    return {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
            "GIT_CONFIG_VALUE_0": f"AUTHORIZATION: basic {basic}"}


def _count_lines(root: Path, names: list[str]) -> int:
    """Lines in new text files. Links, large files and binary files are left out."""
    total = 0
    for name in names:
        file = root / name
        try:
            if file.is_symlink() or not file.is_file() or file.stat().st_size > 1_048_576:
                continue
            data = file.read_bytes()
        except OSError:
            continue
        if b"\0" not in data:
            total += data.count(b"\n") + (not data.endswith(b"\n") if data else 0)
    return total


async def run_git(args: list[str], cwd: Path, *, token: str | None = None, timeout: int = GIT_TIMEOUT) -> GitResult:
    git = os.environ.get("GIT_EXECUTABLE") or "git"
    env = {k: v for k, v in os.environ.items() if k.upper() in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME",
                                                                    "USERPROFILE", "PROGRAMDATA")}
    env.update({
        "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never", "LC_ALL": "C",
        # Ignore the server account's system/global git config, including any
        # credential helper that could leak the operator's own GitHub login.
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
    })
    env.update(_auth_env(token))

    def _run() -> GitResult:
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        p = subprocess.run([git, *args], cwd=str(cwd), env=env, capture_output=True, timeout=timeout,
                           creationflags=flags, check=False)
        return GitResult(p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace"))

    try:
        return await asyncio.to_thread(_run)
    except subprocess.TimeoutExpired as exc:
        raise ServiceUnavailableError("git command timed out", code="GIT_TIMEOUT") from exc


def _git_error(result: GitResult, message: str) -> AppError:
    err = result.stderr.strip().splitlines()[-1:] or [""]
    return ConflictError(message, code="GIT_ERROR", details={"git": err[0][:500]})


class GitHubService:
    def __init__(self, db: AsyncSession, client: GitHubAppClient, settings: Settings) -> None:
        self.db = db
        self.client = client
        self.settings = settings

    # ---- installations (admin) ------------------------------------------------------
    async def register_installation(self, installation_id: str, actor: User, ctx: RequestContext | None) -> ApiIdentity:
        info = await self.client.installation(installation_id)
        account = (info.get("account") or {}).get("login", "")
        if self.settings.github_allowed_orgs and account not in self.settings.github_allowed_orgs:
            raise PermissionDeniedError("Installation account is not an allowed organization")
        existing = await self.db.scalar(select(ApiIdentity).where(
            ApiIdentity.kind == IdentityKind.GITHUB_APP_INSTALLATION, ApiIdentity.external_id == str(installation_id)))
        if existing:
            existing.status = "ACTIVE"
            return existing
        identity = ApiIdentity(user_id=None, kind=IdentityKind.GITHUB_APP_INSTALLATION, provider="github",
                               external_id=str(installation_id), key_alias=account,
                               secret_ref="env:GITHUB_APP_PRIVATE_KEY_PATH",  # noqa: S106 - a reference, not a secret
                               metadata_={"account": account, "target_type": info.get("target_type")})
        self.db.add(identity)
        await self.db.flush()
        await record_audit(self.db, "github.installation.register", actor_id=actor.id, resource_type="api_identity",
                           resource_id=identity.id, details={"installation_id": installation_id, "account": account},
                           context=ctx)
        return identity

    async def installations(self) -> list[ApiIdentity]:
        return list((await self.db.scalars(select(ApiIdentity).where(
            ApiIdentity.kind == IdentityKind.GITHUB_APP_INSTALLATION, ApiIdentity.status == "ACTIVE"))).all())

    async def _installation(self, identity_id: uuid.UUID) -> ApiIdentity:
        identity = await self.db.get(ApiIdentity, identity_id)
        if not identity or identity.kind != IdentityKind.GITHUB_APP_INSTALLATION or identity.status != "ACTIVE":
            raise NotFoundError("GitHub connection not found")
        return identity

    async def list_repositories(self, identity_id: uuid.UUID) -> list[dict[str, Any]]:
        identity = await self._installation(identity_id)
        repos = await self.client.list_repositories(identity.external_id)
        return [{"id": r["id"], "full_name": r["full_name"], "private": r.get("private"),
                 "default_branch": r.get("default_branch"), "description": r.get("description")} for r in repos]

    # ---- project repositories ------------------------------------------------------------
    async def link_repository(self, project: Project, identity_id: uuid.UUID, full_name: str, actor: User,
                              ctx: RequestContext | None) -> Repository:
        identity = await self._installation(identity_id)
        if await self.db.scalar(select(Repository).where(Repository.project_id == project.id)):
            raise ConflictError("Project already has a repository")
        info = await self.client.get_repository(identity.external_id, full_name)
        repo = Repository(project_id=project.id, provider="github", owner=info["owner"]["login"], name=info["name"],
                          full_name=info["full_name"], clone_url=info["clone_url"],
                          default_branch=info.get("default_branch"), external_id=str(info["id"]),
                          api_identity_id=identity.id)
        self.db.add(repo)
        await self.db.flush()
        await record_audit(self.db, "github.repository.link", actor_id=actor.id, resource_type="project",
                           resource_id=project.id, details={"repository": info["full_name"]}, context=ctx)
        return repo

    async def token_for(self, repo: Repository) -> str | None:
        if not repo.api_identity_id:
            return None
        identity = await self._installation(repo.api_identity_id)
        return await self.client.installation_token(identity.external_id)

    async def clone(self, repo: Repository, project_dir: Path, actor: User, ctx: RequestContext | None) -> None:
        project_dir.mkdir(parents=True, exist_ok=True)
        if any(project_dir.iterdir()):
            raise ConflictError("Project directory is not empty; cannot clone into it")
        if not repo.clone_url.startswith("https://"):
            raise ValidationFailedError("Only HTTPS clone URLs are supported")
        result = await run_git(["clone", "--", repo.clone_url, "."], project_dir, token=await self.token_for(repo))
        if result.code:
            raise _git_error(result, "Clone failed")
        repo.cloned_at = datetime.now(UTC)
        await record_audit(self.db, "github.clone", actor_id=actor.id, resource_type="project",
                           resource_id=repo.project_id, details={"repository": repo.full_name}, context=ctx)

    async def remote_branches(self, repo: Repository) -> list[str]:
        if not repo.api_identity_id:
            return []
        identity = await self._installation(repo.api_identity_id)
        return [b["name"] for b in await self.client.list_branches(identity.external_id, repo.full_name)]

    async def create_pull_request(self, repo: Repository, head: str, base: str | None, title: str, body: str | None,
                                  draft: bool, actor: User, ctx: RequestContext | None) -> dict[str, Any]:
        if not repo.api_identity_id:
            raise ValidationFailedError("Repository has no GitHub connection")
        identity = await self._installation(repo.api_identity_id)
        pr = await self.client.create_pull_request(identity.external_id, repo.full_name, {
            "title": title, "head": head, "base": base or repo.default_branch or "main",
            "body": (body or "") + f"\n\n_Opened via V Ai by {actor.display_name}_", "draft": draft})
        await record_audit(self.db, "github.pull_request.create", actor_id=actor.id, resource_type="project",
                           resource_id=repo.project_id,
                           details={"repository": repo.full_name, "number": pr.get("number"), "head": head}, context=ctx)
        return {"number": pr.get("number"), "url": pr.get("html_url"), "state": pr.get("state")}


class GitService:
    """Local git operations inside a project directory."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def validate_branch(name: str) -> str:
        if not _BRANCH_RE.match(name) or name.endswith(".lock") or name.startswith("-"):
            raise ValidationFailedError("Invalid branch name")
        return name

    @staticmethod
    async def _require_repo(project_dir: Path) -> None:
        if not (project_dir / ".git").exists():
            raise ConflictError("Project is not a git repository", code="NOT_A_REPOSITORY")

    async def init(self, project_dir: Path, actor: User, project_id: uuid.UUID, ctx: RequestContext | None) -> None:
        if (project_dir / ".git").exists():
            raise ConflictError("Already a git repository")
        result = await run_git(["init", "-b", "main"], project_dir)
        if result.code:
            raise _git_error(result, "git init failed")
        await record_audit(self.db, "git.init", actor_id=actor.id, resource_type="project", resource_id=project_id,
                           context=ctx)

    async def status(self, project_dir: Path) -> dict[str, Any]:
        await self._require_repo(project_dir)
        result = await run_git(["status", "--porcelain=v1", "-b", "-uall"], project_dir)
        if result.code:
            raise _git_error(result, "git status failed")
        lines = result.stdout.splitlines()
        branch_line = lines[0][3:] if lines and lines[0].startswith("## ") else ""
        files = [{"status": line[:2], "path": line[3:]} for line in lines[1:] if line]
        added, removed = await self._changed_lines(project_dir)
        return {"branch": branch_line.split("...")[0], "tracking": branch_line, "files": files, "clean": not files,
                "additions": added, "deletions": removed}

    async def _changed_lines(self, project_dir: Path) -> tuple[int, int]:
        """Lines added and removed since the last commit; new files count as added, binary files do not."""
        added = removed = 0
        tracked = await run_git(["diff", "HEAD", "--numstat", "--no-ext-diff"], project_dir)
        if not tracked.code:
            for line in tracked.stdout.splitlines():
                plus, minus, *_ = line.split("\t")
                if plus.isdigit() and minus.isdigit():
                    added, removed = added + int(plus), removed + int(minus)
        untracked = await run_git(["ls-files", "--others", "--exclude-standard", "-z"], project_dir)
        if not untracked.code:
            names = [name for name in untracked.stdout.split("\0") if name][:500]
            added += await asyncio.to_thread(_count_lines, project_dir, names)
        return added, removed

    async def diff(self, project_dir: Path, *, staged: bool, path: str | None, max_bytes: int = 2_000_000) -> dict[str, Any]:
        await self._require_repo(project_dir)
        args = ["diff", "--no-color", "--no-ext-diff"] + (["--cached"] if staged else [])
        if path:
            args += ["--", path]
        result = await run_git(args, project_dir)
        if result.code:
            raise _git_error(result, "git diff failed")
        return {"diff": result.stdout[:max_bytes], "truncated": len(result.stdout) > max_bytes}

    async def local_branches(self, project_dir: Path) -> list[dict[str, Any]]:
        await self._require_repo(project_dir)
        result = await run_git(["branch", "--list", "--format=%(HEAD)|%(refname:short)"], project_dir)
        if result.code:
            raise _git_error(result, "git branch failed")
        return [{"name": line.split("|", 1)[1], "current": line.startswith("*")}
                for line in result.stdout.splitlines() if "|" in line]

    async def create_branch(self, project_dir: Path, name: str, start_point: str | None, checkout: bool,
                            actor: User, project_id: uuid.UUID, ctx: RequestContext | None) -> None:
        await self._require_repo(project_dir)
        self.validate_branch(name)
        args = (["switch", "-c", name] if checkout else ["branch", name])
        if start_point:
            args.append(self.validate_branch(start_point))
        result = await run_git(args, project_dir)
        if result.code:
            raise _git_error(result, "Could not create branch")
        await record_audit(self.db, "git.branch.create", actor_id=actor.id, resource_type="project",
                           resource_id=project_id, details={"branch": name}, context=ctx)

    async def commit(self, project_dir: Path, message: str, paths: list[str] | None, actor: User,
                     project_id: uuid.UUID, ctx: RequestContext | None) -> dict[str, Any]:
        await self._require_repo(project_dir)
        add = await run_git(["add", "--", *(paths or ["."])], project_dir)
        if add.code:
            raise _git_error(add, "git add failed")
        author = f"{actor.display_name} <{actor.email}>"
        result = await run_git(["-c", f"user.name={actor.display_name}", "-c", f"user.email={actor.email}",
                                "commit", "-m", message, f"--author={author}"], project_dir)
        if result.code:
            raise _git_error(result, "Nothing to commit" if "nothing to commit" in result.stdout else "git commit failed")
        sha = (await run_git(["rev-parse", "HEAD"], project_dir)).stdout.strip()
        await record_audit(self.db, "git.commit", actor_id=actor.id, resource_type="project", resource_id=project_id,
                           details={"sha": sha}, context=ctx)
        return {"sha": sha}

    async def push(self, project_dir: Path, branch: str, token: str | None, actor: User, project_id: uuid.UUID,
                   ctx: RequestContext | None) -> dict[str, Any]:
        await self._require_repo(project_dir)
        self.validate_branch(branch)
        result = await run_git(["push", "--set-upstream", "origin", f"refs/heads/{branch}:refs/heads/{branch}"],
                               project_dir, token=token)
        if result.code:
            raise _git_error(result, "git push failed")
        await record_audit(self.db, "git.push", actor_id=actor.id, resource_type="project", resource_id=project_id,
                           details={"branch": branch}, context=ctx)
        return {"branch": branch, "pushed": True}
