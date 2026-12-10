"""Workspace-scoped file operations. Every path goes through ``SandboxPath``."""

from __future__ import annotations

import asyncio
import hashlib
import mimetypes
import os
import re
import shutil
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.config import Settings
from app.core.errors import ConflictError, PathSecurityError, ValidationFailedError
from app.models import Project, Workspace
from app.security.paths import SandboxPath
from app.workspaces.service import WorkspaceService

TREE_SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", "dist",
                  "build", ".next", "target"}
MAX_TREE_ENTRIES = 5000
MAX_SEARCH_RESULTS = 500
MAX_SEARCH_FILE_BYTES = 1024 * 1024


@dataclass
class FileMeta:
    path: str
    name: str
    type: str
    size: int
    modified_at: datetime
    etag: str | None = None
    mime_type: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {**self.__dict__, "modified_at": self.modified_at.isoformat()}


def _etag(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _is_binary(data: bytes) -> bool:
    return b"\x00" in data[:8192]


class FileService:
    def __init__(self, db: AsyncSession, workspaces: WorkspaceService, settings: Settings) -> None:
        self.db = db
        self.workspaces = workspaces
        self.settings = settings

    def sandbox(self, ws: Workspace, project: Project) -> SandboxPath:
        root = self.workspaces.layout(ws).projects / project.slug
        root.mkdir(parents=True, exist_ok=True)
        return SandboxPath(root)

    @staticmethod
    def _meta(sb: SandboxPath, p: Path, *, with_etag: bool = False) -> FileMeta:
        st = p.stat()
        is_dir = p.is_dir()
        etag = None
        if with_etag and not is_dir:
            etag = _etag(p.read_bytes())
        return FileMeta(path=sb.relative(p) if p != sb.root else "", name=p.name, type="directory" if is_dir else "file",
                        size=0 if is_dir else st.st_size, modified_at=datetime.fromtimestamp(st.st_mtime, UTC),
                        etag=etag, mime_type=None if is_dir else (mimetypes.guess_type(p.name)[0] or "application/octet-stream"))

    async def tree(self, ws: Workspace, project: Project, path: str, depth: int, include_hidden: bool) -> dict[str, Any]:
        sb = self.sandbox(ws, project)
        base = sb.resolve(path, must_exist=True)
        if not base.is_dir():
            raise ValidationFailedError("Path is not a directory")

        def _walk() -> dict[str, Any]:
            count = 0
            truncated = False

            def node(p: Path, level: int) -> dict[str, Any]:
                nonlocal count, truncated
                meta = self._meta(sb, p).as_dict()
                if p.is_dir() and level < depth:
                    children = []
                    try:
                        entries = sorted(os.scandir(p), key=lambda e: (not e.is_dir(follow_symlinks=False), e.name.lower()))
                    except OSError:
                        entries = []
                    for entry in entries:
                        if entry.is_symlink() or (not include_hidden and entry.name.startswith(".")):
                            continue
                        if entry.is_dir(follow_symlinks=False) and entry.name in TREE_SKIP_DIRS:
                            continue
                        if count >= MAX_TREE_ENTRIES:
                            truncated = True
                            break
                        count += 1
                        children.append(node(Path(entry.path), level + 1))
                    meta["children"] = children
                return meta

            root = node(base, 0)
            return {"root": root, "truncated": truncated, "entries": count}

        return await asyncio.to_thread(_walk)

    async def metadata(self, ws: Workspace, project: Project, path: str) -> FileMeta:
        sb = self.sandbox(ws, project)
        p = sb.resolve(path, must_exist=True)
        return await asyncio.to_thread(self._meta, sb, p, with_etag=True)

    async def read(self, ws: Workspace, project: Project, path: str) -> dict[str, Any]:
        sb = self.sandbox(ws, project)
        p = sb.resolve(path, must_exist=True)
        if not p.is_file():
            raise ValidationFailedError("Path is not a file")
        if p.stat().st_size > self.settings.max_file_read_bytes:
            raise ValidationFailedError("File is too large to open in the editor; download it instead",
                                        details={"max_bytes": self.settings.max_file_read_bytes})
        data = await asyncio.to_thread(p.read_bytes)
        if _is_binary(data):
            raise ValidationFailedError("Binary file; download it instead", code="BINARY_FILE")
        return {"path": sb.relative(p), "content": data.decode("utf-8", errors="replace"), "etag": _etag(data),
                "size": len(data), "encoding": "utf-8"}

    async def write(self, ws: Workspace, project: Project, path: str, content: str | bytes, *,
                    if_match: str | None, create_only: bool, actor_id: uuid.UUID,
                    ctx: RequestContext | None, action: str = "file.write") -> FileMeta:
        sb = self.sandbox(ws, project)
        p = sb.resolve(path)
        if p == sb.root:
            raise PathSecurityError("Cannot write to the project root")
        data = content.encode("utf-8") if isinstance(content, str) else content
        exists = p.exists()
        if exists and p.is_dir():
            raise ConflictError("A directory exists at this path")
        if create_only and exists:
            raise ConflictError("File already exists")
        if if_match is not None:
            current = _etag(p.read_bytes()) if exists else None
            if current != if_match:
                raise ConflictError("File changed since it was read", code="ETAG_MISMATCH",
                                    details={"current_etag": current})
        await self.workspaces.check_quota(ws, len(data) - (p.stat().st_size if exists else 0))

        def _write() -> None:
            p.parent.mkdir(parents=True, exist_ok=True)
            tmp = p.with_name(f".{p.name}.{uuid.uuid4().hex[:8]}.tmp")
            tmp.write_bytes(data)
            os.replace(tmp, p)

        await asyncio.to_thread(_write)
        await record_audit(self.db, action, actor_id=actor_id, resource_type="file",
                           resource_id=f"{project.id}:{sb.relative(p)}"[:100],
                           details={"project_id": str(project.id), "path": sb.relative(p), "bytes": len(data),
                                    "created": not exists}, context=ctx)
        return await asyncio.to_thread(self._meta, sb, p, with_etag=True)

    async def mkdir(self, ws: Workspace, project: Project, path: str, actor_id: uuid.UUID,
                    ctx: RequestContext | None) -> FileMeta:
        sb = self.sandbox(ws, project)
        p = sb.resolve(path)
        if p.exists():
            raise ConflictError("Path already exists")
        await asyncio.to_thread(p.mkdir, parents=True)
        await record_audit(self.db, "file.mkdir", actor_id=actor_id, resource_type="file",
                           resource_id=f"{project.id}:{sb.relative(p)}"[:100],
                           details={"project_id": str(project.id), "path": sb.relative(p)}, context=ctx)
        return self._meta(sb, p)

    async def rename(self, ws: Workspace, project: Project, src: str, dst: str, actor_id: uuid.UUID,
                     ctx: RequestContext | None) -> FileMeta:
        sb = self.sandbox(ws, project)
        a = sb.resolve(src, must_exist=True)
        b = sb.resolve(dst)
        if a == sb.root or b == sb.root:
            raise PathSecurityError("Cannot rename the project root")
        if b.exists():
            raise ConflictError("Destination already exists")
        rel_a = sb.relative(a)
        await asyncio.to_thread(lambda: (b.parent.mkdir(parents=True, exist_ok=True), os.replace(a, b)))
        await record_audit(self.db, "file.rename", actor_id=actor_id, resource_type="file",
                           resource_id=f"{project.id}:{sb.relative(b)}"[:100],
                           details={"project_id": str(project.id), "from": rel_a, "to": sb.relative(b)},
                           context=ctx)
        return self._meta(sb, b)

    async def delete(self, ws: Workspace, project: Project, path: str, recursive: bool, actor_id: uuid.UUID,
                     ctx: RequestContext | None) -> None:
        sb = self.sandbox(ws, project)
        p = sb.resolve(path, must_exist=True)
        if p == sb.root:
            raise PathSecurityError("Cannot delete the project root")
        if p.is_dir() and any(p.iterdir()) and not recursive:
            raise ConflictError("Directory is not empty; pass recursive=true")
        trash = self.workspaces.layout(ws).trash / f"{datetime.now(UTC):%Y%m%dT%H%M%S}-{uuid.uuid4().hex[:6]}-{p.name}"

        def _move() -> None:  # deletions go to the workspace trash (recoverable)
            trash.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(p), str(trash))

        await asyncio.to_thread(_move)
        await record_audit(self.db, "file.delete", actor_id=actor_id, resource_type="file",
                           resource_id=f"{project.id}:{path}"[:100],
                           details={"project_id": str(project.id), "path": path, "recursive": recursive}, context=ctx)

    def download_path(self, ws: Workspace, project: Project, path: str) -> Path:
        p = self.sandbox(ws, project).resolve(path, must_exist=True)
        if not p.is_file():
            raise ValidationFailedError("Path is not a file")
        return p

    async def search(self, ws: Workspace, project: Project, query: str, *, regex: bool, path: str,
                     glob: str | None, max_results: int) -> dict[str, Any]:
        sb = self.sandbox(ws, project)
        base = sb.resolve(path, must_exist=True)
        try:
            pattern = re.compile(query if regex else re.escape(query), re.I)
        except re.error as exc:
            raise ValidationFailedError(f"Invalid regular expression: {exc}") from exc
        limit = min(max_results, MAX_SEARCH_RESULTS)

        def _search() -> dict[str, Any]:
            results: list[dict[str, Any]] = []
            files_scanned = 0
            for dirpath, dirnames, filenames in os.walk(base, followlinks=False):
                dirnames[:] = [d for d in dirnames if d not in TREE_SKIP_DIRS and not d.startswith(".")]
                for name in filenames:
                    fp = Path(dirpath) / name
                    if fp.is_symlink() or (glob and not fp.match(glob)):
                        continue
                    rel = sb.relative(fp)
                    if pattern.search(name) and len(results) < limit:
                        results.append({"path": rel, "line": None, "preview": name, "match": "filename"})
                    try:
                        if fp.stat().st_size > MAX_SEARCH_FILE_BYTES:
                            continue
                        data = fp.read_bytes()
                    except OSError:
                        continue
                    if _is_binary(data):
                        continue
                    files_scanned += 1
                    for lineno, line in enumerate(data.decode("utf-8", errors="replace").splitlines(), 1):
                        if pattern.search(line):
                            results.append({"path": rel, "line": lineno, "preview": line.strip()[:300],
                                            "match": "content"})
                            if len(results) >= limit:
                                return {"results": results, "truncated": True, "files_scanned": files_scanned}
            return {"results": results, "truncated": False, "files_scanned": files_scanned}

        return await asyncio.to_thread(_search)
