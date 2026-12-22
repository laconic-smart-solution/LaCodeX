from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

_SECRET_PATTERNS = [
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{10,}"),
    re.compile(r"sk-[A-Za-z0-9_\-]{16,}"),
    re.compile(r"lac_dev_[A-Za-z0-9_\-]{16,}"),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-]{12,}"),
    re.compile(r"(?i)(x-api-key|x-proxy-key|authorization)\s*[:=]\s*[^\s,;]+"),
]


def redact_secrets(text: str) -> str:
    """Scrub API keys, device tokens, and bearer credentials before logging."""
    out = text
    for pat in _SECRET_PATTERNS:
        out = pat.sub("[REDACTED]", out)
    return out


@dataclass(frozen=True)
class UpstreamConfig:
    name: str
    base_url: str
    timeout_seconds: float = 600.0


@dataclass(frozen=True)
class AppConfig:
    name: str
    display_name: str
    enabled: bool
    default_upstream: str
    allowed_upstreams: tuple[str, ...]
    proxy_key_env: str | None = None
    rate_limit_per_minute: int = 120

    def expected_proxy_key(self) -> str | None:
        if not self.proxy_key_env:
            return None
        val = os.getenv(self.proxy_key_env, "").strip()
        return val or None


@dataclass
class ProxySettings:
    host: str = "0.0.0.0"
    port: int = 8090
    config_path: Path = field(default_factory=lambda: BASE_DIR / "apps.json")
    db_path: Path = field(default_factory=lambda: BASE_DIR / "data" / "proxy_stats.db")
    log_dir: Path = field(default_factory=lambda: BASE_DIR / "logs")
    default_timeout_seconds: float = 600.0
    max_body_bytes: int = 10 * 1024 * 1024
    admin_key: str | None = None
    connect_port: int = 8091
    connect_username: str = "lacodex"
    connect_key: str | None = None
    upstreams: dict[str, UpstreamConfig] = field(default_factory=dict)
    apps: dict[str, AppConfig] = field(default_factory=dict)


def _resolve_path(raw: str | Path, base: Path) -> Path:
    p = Path(raw)
    return p if p.is_absolute() else (base / p)


def _validate_url(name: str, url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(f"Upstream '{name}' has invalid base_url: {url!r}")
    return url.rstrip("/")


def load_registry(config_path: Path) -> tuple[dict[str, UpstreamConfig], dict[str, AppConfig]]:
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    upstreams: dict[str, UpstreamConfig] = {}
    for name, item in raw.get("upstreams", {}).items():
        clean_name = str(name).strip().lower()
        base_url = _validate_url(clean_name, str(item["base_url"]))
        timeout = float(item.get("timeout_seconds", 600.0))
        upstreams[clean_name] = UpstreamConfig(
            name=clean_name,
            base_url=base_url,
            timeout_seconds=timeout,
        )

    apps: dict[str, AppConfig] = {}
    for name, item in raw.get("apps", {}).items():
        clean_name = str(name).strip().lower()
        default_up = str(item["default_upstream"]).strip().lower()
        allowed = tuple(str(u).strip().lower() for u in item.get("allowed_upstreams", [default_up]))
        if default_up not in upstreams:
            raise ValueError(f"App '{clean_name}' references unknown default_upstream '{default_up}'")
        for u in allowed:
            if u not in upstreams:
                raise ValueError(f"App '{clean_name}' references unknown allowed_upstream '{u}'")
        if default_up not in allowed:
            allowed = (default_up, *allowed)

        apps[clean_name] = AppConfig(
            name=clean_name,
            display_name=str(item.get("display_name") or clean_name),
            enabled=bool(item.get("enabled", True)),
            default_upstream=default_up,
            allowed_upstreams=allowed,
            proxy_key_env=(str(item["proxy_key_env"]).strip() if item.get("proxy_key_env") else None),
            rate_limit_per_minute=max(1, int(item.get("rate_limit_per_minute", 120))),
        )

    return upstreams, apps


def load_settings(base_dir: Path | None = None) -> ProxySettings:
    root = base_dir or BASE_DIR
    env_file = root / ".env"
    if env_file.exists():
        load_dotenv(env_file, override=False)

    config_path = _resolve_path(os.getenv("PROXY_CONFIG_PATH", "apps.json"), root)
    db_path = _resolve_path(os.getenv("PROXY_DB_PATH", "data/proxy_stats.db"), root)
    log_dir = _resolve_path(os.getenv("PROXY_LOG_DIR", "logs"), root)
    admin_key = os.getenv("PROXY_ADMIN_KEY", "").strip() or None
    connect_key = os.getenv("PROXY_CONNECT_KEY", "").strip() or os.getenv("PROXY_KEY_LACODEX", "").strip() or None

    upstreams, apps = load_registry(config_path)
    return ProxySettings(
        host=os.getenv("PROXY_HOST", "0.0.0.0").strip() or "0.0.0.0",
        port=int(os.getenv("PROXY_PORT", "8090")),
        config_path=config_path,
        db_path=db_path,
        log_dir=log_dir,
        default_timeout_seconds=float(os.getenv("PROXY_TIMEOUT_SECONDS", "600")),
        max_body_bytes=int(os.getenv("PROXY_MAX_BODY_BYTES", str(10 * 1024 * 1024))),
        admin_key=admin_key,
        connect_port=int(os.getenv("PROXY_CONNECT_PORT", "8091")),
        connect_username=os.getenv("PROXY_CONNECT_USERNAME", "lacodex").strip() or "lacodex",
        connect_key=connect_key,
        upstreams=upstreams,
        apps=apps,
    )
