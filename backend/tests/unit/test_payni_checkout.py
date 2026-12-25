from decimal import Decimal

import httpx
import pytest

from app.billing.catalog import credit_charge, token_charge
from app.billing.checkout import CheckoutService
from app.billing.payni import PayniClient
from app.billing.pricing import DEFAULTS, plan_charge
from app.core.errors import ValidationFailedError
from app.core.redis import InMemoryBroker
from app.schemas.pricing import PlansContent


def test_plan_and_token_prices_match_the_pricing_page():
    plans = PlansContent.model_validate(DEFAULTS["plans"])
    assert plan_charge(plans, "studio") == ("Studio workspace, 30 days", Decimal("70"))
    label, amount = token_charge("sonnet-5-5", 1_000_000)
    assert amount == Decimal("3.33")
    assert "Sonnet" in label
    assert credit_charge("25.5") == ("Top up credit, 25.50 USD", Decimal("25.50"))
    assert credit_charge("25.5", "THB") == ("Top up credit, 25.50 THB", Decimal("25.50"))


@pytest.mark.asyncio
async def test_checkout_uses_the_server_price_and_stores_the_redirect():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["body"] = request.read().decode()
        return httpx.Response(200, json={"data": {"url": "https://payni.io/pay/abc", "transId": "abc"}})

    payni = PayniClient("https://payni.io", "app_test", "sk_test", transport=httpx.MockTransport(handler))
    service = CheckoutService(InMemoryBroker(), payni, "USD")
    user = __import__("uuid").uuid4()
    record = await service.start(
        user_id=user,
        username="alice",
        kind="plan",
        plan_id="personal",
        model_id=None,
        tokens=None,
        amount=None,
        return_url="https://pricing.example/buy",
        origin="https://pricing.example",
    )
    assert record["amount"] == "40.00"
    assert record["redirect_url"] == "https://payni.io/pay/abc"
    assert "/api/v1/external/generate-redirect-url" in seen["url"]
    assert '"amount": 40.0' in seen["body"] or '"amount":40.0' in seen["body"]
    assert "checkout=" in seen["body"]
    with pytest.raises(ValidationFailedError):
        await service.start(
            user_id=user,
            username="alice",
            kind="plan",
            plan_id="personal",
            model_id=None,
            tokens=None,
            amount=None,
            return_url="https://evil.example/buy",
            origin="https://pricing.example",
        )
    credit = await service.start(
        user_id=user,
        username="alice",
        kind="credit",
        plan_id=None,
        model_id=None,
        tokens=None,
        amount=Decimal("25.50"),
        return_url="https://pricing.example/buy",
        origin="https://pricing.example",
    )
    assert credit["amount"] == "25.50"
    assert credit["label"] == "Top up credit, 25.50 USD"
