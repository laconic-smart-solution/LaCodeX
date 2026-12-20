import json

import httpx
import pytest

from app.core.errors import AuthenticationError, ConflictError, ServiceUnavailableError
from app.security.authorize_server import AuthorizeServerClient


def _client(handler) -> AuthorizeServerClient:
    return AuthorizeServerClient(
        "https://auth.example/v1",
        "lacodex",
        transport=httpx.MockTransport(handler),
    )


def _account(**overrides):
    data = {
        "userId": "user-9",
        "email": "ada@example.com",
        "otpVerified": False,
        "token": None,
    }
    data.update(overrides)
    return {"success": 1, "data": data}


@pytest.mark.asyncio
async def test_login_sends_application_code_and_keeps_otp_pending():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["header"] = request.headers.get("X-Application-Code")
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json=_account())

    account = await _client(handler).login("Ada", "secret-pass")
    assert seen["url"] == "https://auth.example/v1/lcn-sso/auth/login"
    assert seen["header"] == "lacodex"
    assert seen["body"] == {"username": "Ada", "password": "secret-pass"}
    assert account.user_id == "user-9"
    assert account.otp_verified is False
    assert account.access_token is None


@pytest.mark.asyncio
async def test_sign_up_and_verify_otp_return_a_token():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/sign-up"):
            assert request.url.params["applicationCode"] == "lacodex"
            body = json.loads(request.content)
            assert body["username"] == "ada" and body["lastName"] == "-"
            return httpx.Response(200, json=_account())
        assert request.url.params["otp"] == "123456"
        assert request.url.params["applicationCode"] == "lacodex"
        return httpx.Response(
            200,
            json=_account(
                otpVerified=True,
                token={"access_token": "access-1", "refresh_token": "refresh-1", "expires_in": 120},
            ),
        )

    client = _client(handler)
    pending = await client.sign_up(
        username="ada", email="ada@example.com", password="secret-pass", first_name="Ada", last_name="-"
    )
    assert pending.otp_verified is False
    verified = await client.verify_otp("ada@example.com", "123456")
    assert verified.otp_verified is True
    assert verified.access_token == "access-1"
    assert verified.refresh_token == "refresh-1"
    assert verified.expires_in == 120


@pytest.mark.asyncio
async def test_refresh_sends_the_refresh_token_and_application_code():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["header"] = request.headers.get("X-Application-Code")
        return httpx.Response(
            200,
            json={"success": 1, "data": {"access_token": "access-2", "refresh_token": "refresh-2", "expires_in": 120}},
        )

    tokens = await _client(handler).refresh("refresh-1")
    assert seen["url"] == "https://auth.example/v1/lcn-sso/auth/refresh?refreshToken=refresh-1"
    assert seen["header"] == "lacodex"
    assert tokens.access_token == "access-2"
    assert tokens.refresh_token == "refresh-2"
    assert tokens.expires_in == 120


@pytest.mark.asyncio
async def test_authorize_server_errors_use_its_message():
    def conflict(request: httpx.Request) -> httpx.Response:
        return httpx.Response(409, json={"message": "Username already exists"})

    def refused(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"message": "Wrong username or password"})

    def down(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"message": "nope"})

    def missing(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"message": "User not found with email: ada@example.com"})

    with pytest.raises(ConflictError, match="Username already exists"):
        await _client(conflict).sign_up(
            username="ada", email="ada@example.com", password="secret-pass", first_name="Ada", last_name="-"
        )
    with pytest.raises(AuthenticationError, match="Wrong username or password"):
        await _client(refused).login("ada", "secret-pass")
    with pytest.raises(AuthenticationError, match="User not found"):
        await _client(missing).verify_otp("ada@example.com", "000000")
    with pytest.raises(ServiceUnavailableError):
        await _client(down).resend_otp("ada@example.com")
