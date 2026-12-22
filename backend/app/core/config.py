"""Application configuration loaded from environment variables / .env files."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- general -----------------------------------------------------------
    app_name: str = "Laconic AI Workspace"
    environment: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api/v1"
    log_level: str = "INFO"
    log_json: bool = True
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    host: str = "127.0.0.1"
    port: int = 8000

    # --- database: postgres | oracle -----------------------------------------
    db_type: Literal["postgres", "oracle"] = "postgres"
    db_host: str = "127.0.0.1"
    db_port: int = 5432
    db_name: str = "laconic_ai_workspace"  # Oracle: service name, for example LACONIC
    db_user: str = "postgres"
    db_password: SecretStr = SecretStr("")
    db_schema: str = "laconic"  # PostgreSQL schema. Oracle uses the login user's schema.
    db_pool_size: int = 10
    db_max_overflow: int = 20
    db_echo: bool = False

    # --- Redis-compatible service ---------------------------------------------
    redis_host: str = "127.0.0.1"
    redis_port: int = 6379
    redis_password: SecretStr | None = None
    redis_db: int = 0
    redis_ssl: bool = False
    redis_key_prefix: str = "laconic"
    redis_max_connections: int = 200

    # --- authentication ------------------------------------------------------
    # dev:            HMAC-signed development tokens issued by /api/v1/auth/dev-token
    # sso:            Laconic authorize server (lcn-sso) access token, checked with its JWKS
    # trusted_header: identity asserted by the company Apache/SSO layer in a header
    auth_mode: Literal["dev", "sso", "trusted_header"] = "dev"
    sso_base_url: str = "https://api-auths.laconic.co.th/v1"
    sso_jwks_url: str = "https://api-auths.laconic.co.th/v1/lcn-sso/auth/jwks.json"
    sso_application_code: str = "lacodex"
    # File server that stores desktop installers. The browser never calls it directly.
    file_service_base_url: str = "https://pdn-api-files.laconic.co.th"
    # Hosted checkout for the pricing site. Secret stays on the server.
    payni_base_url: str = "https://payni.io"
    payni_app_id: str = ""
    payni_app_secret: SecretStr = SecretStr("")
    payni_currency: str = "USD"
    auth_secret_key: SecretStr = SecretStr("")
    dev_token_ttl_minutes: int = 480
    dev_auth_allow_token_issue: bool = True
    trusted_header_user: str = "X-Remote-User"
    trusted_header_email: str = "X-Remote-Email"
    trusted_proxy_ips: list[str] = Field(default_factory=lambda: ["127.0.0.1", "::1"])

    # --- workspaces & storage -------------------------------------------------
    workspaces_root: Path = REPO_ROOT / "var" / "workspaces"
    backups_root: Path = REPO_ROOT / "var" / "backups"
    secrets_dir: Path = REPO_ROOT / "var" / "secrets"
    secrets_encryption_key: SecretStr | None = None
    default_storage_quota_mb: int = 2048
    default_cpu_limit: float = 2.0
    default_memory_limit_mb: int = 4096
    max_file_read_bytes: int = 2 * 1024 * 1024
    max_upload_bytes: int = 50 * 1024 * 1024

    # --- runtime ----------------------------------------------------------------
    runtime_provider: Literal["local"] = "local"
    runtime_worker_name: str = "local-dev-worker"
    # When true, any runtime whose isolation level is below "isolated" refuses
    # to execute agent tools or terminal commands. MUST be true in production.
    runtime_require_isolation: bool = False

    # --- Claude Code / Agent SDK --------------------------------------------------
    claude_cli_path: str | None = None  # default: CLI bundled with claude-agent-sdk
    claude_default_model: str = "claude-sonnet-5-5"
    claude_allowed_models: list[str] = Field(
        default_factory=lambda: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"]
    )
    claude_small_fast_model: str = "claude-haiku-5-5"
    claude_max_turns: int = 60
    claude_idle_timeout_seconds: int = 900
    claude_approval_timeout_seconds: int = 600
    claude_max_sessions_per_user: int = 3
    claude_max_concurrent_runners: int = 40
    claude_allow_web_tools: bool = False

    # --- LiteLLM gateway ---------------------------------------------------------
    litellm_base_url: str = "http://127.0.0.1:4000"
    litellm_master_key: SecretStr | None = None
    litellm_default_user_budget_usd: float = 50.0
    litellm_budget_duration: str = "30d"
    litellm_rpm_limit: int = 60
    litellm_tpm_limit: int = 400_000
    litellm_timeout_seconds: float = 15.0

    # --- GitHub App ---------------------------------------------------------------
    github_api_url: str = "https://api.github.com"
    github_app_id: str | None = None
    github_app_private_key_path: Path | None = None
    github_allowed_orgs: list[str] = Field(default_factory=list)

    # --- terminal -------------------------------------------------------------------
    terminal_enabled: bool = True
    terminal_timeout_seconds: int = 300
    terminal_max_output_bytes: int = 1024 * 1024
    terminal_max_processes_per_user: int = 2

    # --- usage / budgets --------------------------------------------------------------
    default_monthly_budget_usd: float = 50.0
    budget_alert_thresholds: list[float] = Field(default_factory=lambda: [0.8, 1.0])

    # --- rate limiting ------------------------------------------------------------------
    rate_limit_per_minute: int = 240

    # --- local sessions & LLM proxy -----------------------------------------------------
    device_token_ttl_hours: int = 12
    llm_proxy_max_body_bytes: int = 10 * 1024 * 1024
    llm_proxy_timeout_seconds: float = 600.0
    llm_proxy_rate_limit_per_minute: int = 120
    llm_proxy_max_concurrent_per_user: int = 6
    local_event_store_command_output: bool = False
    local_event_max_batch_size: int = 100
    local_event_max_payload_bytes: int = 256 * 1024
    mcp_connect_proxy_url: str = ""
    mcp_connect_proxy_username: str = "lacodex"
    mcp_connect_proxy_password: SecretStr = SecretStr("")
    google_mcp_client_id: str = ""
    google_mcp_client_secret: SecretStr = SecretStr("")
    google_mcp_callback_port: int = 19876

    @model_validator(mode="after")
    def _validate_production(self) -> Settings:
        if self.environment == "production":
            problems = []
            if self.auth_mode == "dev":
                problems.append("AUTH_MODE=dev is not allowed in production")
            if self.auth_mode == "sso" and not self.sso_jwks_url.strip():
                problems.append("SSO_JWKS_URL is required when AUTH_MODE=sso")
            if not self.runtime_require_isolation:
                problems.append("RUNTIME_REQUIRE_ISOLATION must be true in production")
            if len(self.auth_secret_key.get_secret_value()) < 32:
                problems.append("AUTH_SECRET_KEY must be at least 32 characters")
            if problems:
                raise ValueError("; ".join(problems))
        return self

    @property
    def is_dev_auth(self) -> bool:
        return self.auth_mode == "dev"


@lru_cache
def get_settings() -> Settings:
    return Settings()
