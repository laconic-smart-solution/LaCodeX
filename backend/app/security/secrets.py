"""Secret storage abstraction.

Database rows hold only *references* (``secret://<namespace>/<name>``); the
secret material lives in a SecretStore. The default implementation encrypts
each secret with Fernet (AES-128-CBC + HMAC) into ``SECRETS_DIR``. It can be
replaced by Windows Credential Manager, HashiCorp Vault, Azure Key Vault, etc.
by implementing the same interface.
"""

from __future__ import annotations

import os
import re
from abc import ABC, abstractmethod
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from app.core.errors import ServiceUnavailableError

_REF_RE = re.compile(r"^secret://([a-z0-9_-]+)/([A-Za-z0-9_.-]+)$")


class SecretStore(ABC):
    @abstractmethod
    def put(self, namespace: str, name: str, value: str) -> str:
        """Store a secret and return its reference."""

    @abstractmethod
    def get(self, ref: str) -> str: ...

    @abstractmethod
    def delete(self, ref: str) -> None: ...

    @staticmethod
    def make_ref(namespace: str, name: str) -> str:
        ref = f"secret://{namespace}/{name}"
        if not _REF_RE.match(ref):
            raise ValueError("invalid secret namespace/name")
        return ref

    @staticmethod
    def parse_ref(ref: str) -> tuple[str, str]:
        m = _REF_RE.match(ref)
        if not m:
            raise ValueError("invalid secret reference")
        return m.group(1), m.group(2)


class EncryptedFileSecretStore(SecretStore):
    def __init__(self, root: Path, key: str | None) -> None:
        self.root = root
        self._fernet = Fernet(key.encode()) if key else None

    def _require(self) -> Fernet:
        if self._fernet is None:
            raise ServiceUnavailableError("Secret store is not configured (SECRETS_ENCRYPTION_KEY missing)")
        return self._fernet

    def _path(self, ref: str) -> Path:
        ns, name = self.parse_ref(ref)
        return self.root / ns / f"{name}.secret"

    def put(self, namespace: str, name: str, value: str) -> str:
        ref = self.make_ref(namespace, name)
        path = self._path(ref)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(self._require().encrypt(value.encode()))
        os.replace(tmp, path)
        return ref

    def get(self, ref: str) -> str:
        path = self._path(ref)
        try:
            return self._require().decrypt(path.read_bytes()).decode()
        except FileNotFoundError as exc:
            raise ServiceUnavailableError("Referenced secret is missing") from exc
        except InvalidToken as exc:
            raise ServiceUnavailableError("Referenced secret cannot be decrypted") from exc

    def delete(self, ref: str) -> None:
        self._path(ref).unlink(missing_ok=True)


class InMemorySecretStore(SecretStore):
    def __init__(self) -> None:
        self.data: dict[str, str] = {}

    def put(self, namespace: str, name: str, value: str) -> str:
        ref = self.make_ref(namespace, name)
        self.data[ref] = value
        return ref

    def get(self, ref: str) -> str:
        if ref not in self.data:
            raise ServiceUnavailableError("Referenced secret is missing")
        return self.data[ref]

    def delete(self, ref: str) -> None:
        self.data.pop(ref, None)
