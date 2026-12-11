"""Against the *running* LiteLLM gateway (scripts/start-litellm.ps1), skipped when it is not reachable.

* Virtual key issuance with budget/rate limits through the real admin API.
* Unauthorized keys are rejected by the gateway.
* ``LACONIC_LIVE_TESTS=1`` additionally sends one real, minimal Claude request
  through the gateway (needs ANTHROPIC_API_KEY configured for LiteLLM).
"""

import os
import uuid

import httpx
import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.litellm.gateway import LiteLLMGateway
from app.litellm.user_keys import save_user_key
from app.models import ApiIdentity, User
from app.security.secrets import InMemorySecretStore

pytestmark = [pytest.mark.integration, pytest.mark.live]


@pytest.fixture
async def live_gateway(container):
    env = get_settings()
    if not env.litellm_master_key:
        pytest.skip("LITELLM_MASTER_KEY not configured")
    settings = container.settings.model_copy(update={"litellm_base_url": env.litellm_base_url,
                                                     "litellm_master_key": env.litellm_master_key})
    gw = LiteLLMGateway(settings, InMemorySecretStore())
    if not (await gw.health())["reachable"]:
        pytest.skip(f"LiteLLM not reachable at {env.litellm_base_url}")
    yield gw, settings
    await gw.close()


async def test_virtual_key_issued_and_enforced(live_gateway, container, api):
    gw, settings = live_gateway
    u = await api.create_user(f"live{uuid.uuid4().hex[:6]}")
    async with container.database.session() as db:
        user = await db.get(User, uuid.UUID(u["id"]))
        save_user_key(gw.secrets, user.id, "sk-ant-test-0123456789")
        cred = await gw.credential_for(db, user)
        assert cred.token.startswith("sk-")
        identity = (await db.scalars(select(ApiIdentity).where(ApiIdentity.user_id == user.id))).one()
        assert identity.secret_ref and cred.token not in str(identity.metadata_)
    master = {"Authorization": f"Bearer {settings.litellm_master_key.get_secret_value()}"}
    async with httpx.AsyncClient(base_url=settings.litellm_base_url, timeout=30) as c:
        info = (await c.get("/key/info", params={"key": cred.token}, headers=master)).json()["info"]
        assert info["user_id"] == u["id"]
        assert info["max_budget"] == settings.litellm_default_user_budget_usd
        assert info["rpm_limit"] == settings.litellm_rpm_limit
        assert "claude-sonnet-5-5" in info["models"]
        # A forged key is rejected before any provider call.
        bad = await c.post("/v1/messages", headers={"Authorization": "Bearer sk-forged", "anthropic-version": "2023-06-01"},
                           json={"model": "claude-sonnet-5-5", "max_tokens": 5,
                                 "messages": [{"role": "user", "content": "hi"}]})
        assert bad.status_code in (400, 401, 403)
        # A virtual key cannot use models outside its allow-list.
        other = await c.post("/v1/messages", headers={"Authorization": f"Bearer {cred.token}"},
                             json={"model": "gpt-4o", "max_tokens": 5, "messages": [{"role": "user", "content": "hi"}]})
        assert other.status_code in (400, 401, 403, 404)

        if os.environ.get("LACONIC_LIVE_TESTS") == "1":
            r = await c.post("/v1/messages", headers={"Authorization": f"Bearer {cred.token}",
                                                      "anthropic-version": "2023-06-01"},
                             json={"model": settings.claude_small_fast_model, "max_tokens": 16,
                                   "messages": [{"role": "user", "content": "Reply with the word OK."}]})
            assert r.status_code == 200, r.text
            assert r.json()["content"][0]["type"] == "text"
    async with container.database.session() as db:
        await gw.revoke_user(db, await db.get(User, uuid.UUID(u["id"])))
