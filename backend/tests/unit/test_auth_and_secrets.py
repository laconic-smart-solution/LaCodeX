import os
import time

import pytest
from starlette.requests import Request

from app.core.config import Settings
from app.core.errors import AuthenticationError, ServiceUnavailableError
from app.runtime.provider import LocalRuntimeProvider
from app.security.auth import DevTokenAuthProvider, TrustedHeaderAuthProvider
from app.security.redaction import REDACTED, redact
from app.security.secrets import EncryptedFileSecretStore

SECRET = "x" * 40


def _request(headers: dict[str, str], client: str = "127.0.0.1") -> Request:
    return Request({"type": "http", "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
                    "client": (client, 1234), "query_string": b""})


async def test_dev_token_roundtrip():
    auth = DevTokenAuthProvider(SECRET, 5)
    token, exp = auth.issue("user-1")
    assert exp > time.time()
    identity = await auth.authenticate(_request({"Authorization": f"Bearer {token}"}))
    assert identity.subject == "user-1" and identity.is_local_user_id


@pytest.mark.parametrize("mutate", [
    lambda t: t[:-2] + ("aa" if not t.endswith("aa") else "bb"),
    lambda t: "e30" + t[3:],
    lambda t: "garbage",
    lambda t: "",
])
async def test_dev_token_tampering_rejected(mutate):
    auth = DevTokenAuthProvider(SECRET, 5)
    token, _ = auth.issue("user-1")
    with pytest.raises(AuthenticationError):
        await auth.authenticate(_request({"Authorization": f"Bearer {mutate(token)}"}))


async def test_dev_token_expiry_and_other_key():
    auth = DevTokenAuthProvider(SECRET, 5)
    token, _ = auth.issue("u", ttl_seconds=-1)
    with pytest.raises(AuthenticationError):
        auth.verify(token)
    good, _ = auth.issue("u")
    with pytest.raises(AuthenticationError):
        DevTokenAuthProvider("y" * 40, 5).verify(good)


def test_dev_token_requires_strong_secret():
    with pytest.raises(ValueError):
        DevTokenAuthProvider("short", 5)


async def test_trusted_header_only_from_proxy():
    auth = TrustedHeaderAuthProvider("X-Remote-User", "X-Remote-Email", ["10.0.0.5"])
    ident = await auth.authenticate(_request({"X-Remote-User": "jdoe"}, client="10.0.0.5"))
    assert ident.subject == "jdoe" and not ident.is_local_user_id
    with pytest.raises(AuthenticationError):  # spoofed header from a client that bypassed Apache
        await auth.authenticate(_request({"X-Remote-User": "admin"}, client="10.9.9.9"))
    with pytest.raises(AuthenticationError):
        await auth.authenticate(_request({}, client="10.0.0.5"))


def test_sso_jwt_accepts_authorize_server_claims():
    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    from app.security.auth import SsoJwtAuthProvider

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    token = jwt.encode(
        {
            "sub": "user-1",
            "userid": "user-1",
            "email": "Ada@Example.com",
            "preferred_username": "Ada",
            "azp": "lacodex",
        },
        key,
        algorithm="RS256",
    )
    auth = SsoJwtAuthProvider("https://auth.example/jwks.json", "lacodex")

    class _Key:
        def __init__(self) -> None:
            self.key = key.public_key()

    auth._jwks = type("JWKS", (), {"get_signing_key_from_jwt": lambda self, _token: _Key()})()
    identity = auth.verify(token)
    assert identity.subject == "user-1"
    assert identity.email == "Ada@Example.com"
    assert identity.username == "Ada"
    assert identity.provider == "sso"


def test_sso_jwt_accepts_numeric_subject():
    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    from app.security.auth import SsoJwtAuthProvider

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    token = jwt.encode(
        {"sub": 42, "userid": 42, "email": "ada@example.com", "azp": "lacodex"},
        key,
        algorithm="RS256",
    )
    auth = SsoJwtAuthProvider("https://auth.example/jwks.json", "lacodex")

    class _Key:
        def __init__(self) -> None:
            self.key = key.public_key()

    auth._jwks = type("JWKS", (), {"get_signing_key_from_jwt": lambda self, _token: _Key()})()
    identity = auth.verify(token)
    assert identity.subject == "42"
    assert identity.email == "ada@example.com"


def test_sso_jwt_rejects_other_application_and_refresh_tokens():
    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa

    from app.security.auth import SsoJwtAuthProvider

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    auth = SsoJwtAuthProvider("https://auth.example/jwks.json", "lacodex")

    class _Key:
        def __init__(self) -> None:
            self.key = key.public_key()

    auth._jwks = type("JWKS", (), {"get_signing_key_from_jwt": lambda self, _token: _Key()})()
    other = jwt.encode({"sub": "user-1", "azp": "property"}, key, algorithm="RS256")
    refresh = jwt.encode({"sub": "user-1", "azp": "lacodex", "token_type": "refresh"}, key, algorithm="RS256")
    with pytest.raises(AuthenticationError):
        auth.verify(other)
    with pytest.raises(AuthenticationError):
        auth.verify(refresh)


def test_production_settings_guard():
    with pytest.raises(ValueError):
        Settings(environment="production", auth_mode="dev", _env_file=None)
    with pytest.raises(ValueError):
        Settings(environment="production", auth_mode="trusted_header", runtime_require_isolation=False,
                 auth_secret_key="z" * 40, _env_file=None)


def test_redaction_removes_credentials():
    data = {
        "password": "hunter2", "api_key": "abc", "nested": {"Authorization": "Bearer x", "ok": "fine"},
        "text": "key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA and ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 end",
        "list": ["sk-abcdefghijklmnopqrstuvwxyz"],
        "pem": "-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----",
    }
    out = redact(data)
    flat = str(out)
    for leaked in ("hunter2", "sk-ant-api03", "ghp_ABC", "sk-abcdefghij", "MIIE", "Bearer x"):
        assert leaked not in flat
    assert out["password"] == REDACTED and out["nested"]["ok"] == "fine"


def test_encrypted_secret_store(tmp_path):
    from cryptography.fernet import Fernet

    store = EncryptedFileSecretStore(tmp_path, Fernet.generate_key().decode())
    ref = store.put("litellm", "user-1", "sk-very-secret-value")
    assert ref == "secret://litellm/user-1"
    raw = (tmp_path / "litellm" / "user-1.secret").read_bytes()
    assert b"sk-very-secret-value" not in raw
    assert store.get(ref) == "sk-very-secret-value"
    store.delete(ref)
    with pytest.raises(ServiceUnavailableError):
        store.get(ref)
    with pytest.raises(ValueError):
        store.put("../x", "y", "z")
    with pytest.raises(ServiceUnavailableError):
        EncryptedFileSecretStore(tmp_path, None).put("a", "b", "c")


def test_agent_environment_scrubs_server_secrets(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PASSWORD", "db-secret")
    monkeypatch.setenv("LITELLM_MASTER_KEY", "sk-master")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-provider")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "aws")
    provider = LocalRuntimeProvider(Settings(workspaces_root=tmp_path, _env_file=None))
    layout = provider.layout("dev-x")
    spec = provider.agent_launch_spec(layout, layout.projects / "p", {"ANTHROPIC_BASE_URL": "http://gw",
                                                                      "ANTHROPIC_AUTH_TOKEN": "user-virtual-key"})
    # The SDK merges os.environ with spec.env: every non-allowlisted inherited var must be overridden.
    merged = {**os.environ, **spec.env}
    for key in ("DB_PASSWORD", "LITELLM_MASTER_KEY", "ANTHROPIC_API_KEY", "AWS_SECRET_ACCESS_KEY"):
        assert merged[key] == ""
    assert merged["ANTHROPIC_AUTH_TOKEN"] == "user-virtual-key"
    assert merged["CLAUDE_CONFIG_DIR"] == str(layout.claude_config)
    assert merged["USERPROFILE"] == str(layout.home)
    assert merged.get("PATH")


def test_log_lines_never_contain_access_tokens():
    import logging

    from app.core.logging import SecretScrubFilter

    record = logging.LogRecord("uvicorn.error", logging.INFO, "", 0, '%s - "WebSocket %s" [accepted]',
                               ("127.0.0.1:1", "/api/v1/agent/x?access_token=eyJabc.def.ghi&after_sequence=0"), None)
    SecretScrubFilter().filter(record)
    line = record.getMessage()
    assert "eyJabc" not in line and "access_token=[REDACTED]&after_sequence=0" in line
    plain = logging.LogRecord("x", logging.INFO, "", 0, "count %d", (5,), None)
    SecretScrubFilter().filter(plain)
    assert plain.getMessage() == "count 5"
