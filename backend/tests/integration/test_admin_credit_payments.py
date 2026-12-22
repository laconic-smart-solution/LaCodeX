"""Admin confirmation of a paid credit top-up."""

import uuid
from decimal import Decimal

import pytest

from app.models import BillingPayment

pytestmark = pytest.mark.integration


async def test_admin_sees_a_paid_credit_top_up_and_confirms_it(client, api, container):
    admin = await api.create_user("payadmin", roles=["SUPER_ADMIN"])
    owner = await api.create_user("payowner")
    async with container.database.session() as db:
        db.add(
            BillingPayment(
                user_id=uuid.UUID(owner["id"]),
                reference="lcx-creditpaid01",
                kind="credit",
                label="Top up credit, 25.50 USD",
                amount=Decimal("25.50"),
                currency="USD",
                status="PAID",
            )
        )
        await db.commit()

    listed = await client.get(f"/admin/users/{owner['id']}/payments", headers=admin["headers"])
    assert listed.status_code == 200, listed.text
    assert listed.json() == [
        {
            "reference": "lcx-creditpaid01",
            "kind": "credit",
            "label": "Top up credit, 25.50 USD",
            "amount": "25.50",
            "currency": "USD",
            "status": "PAID",
            "paid_at": None,
            "received_at": None,
            "created_at": listed.json()[0]["created_at"],
        }
    ]

    received = await client.post(
        f"/admin/users/{owner['id']}/payments/lcx-creditpaid01/receive",
        headers=admin["headers"],
    )
    assert received.status_code == 200, received.text
    assert received.json()["status"] == "RECEIVED"
    assert received.json()["amount"] == "25.50"

    again = await client.get(f"/admin/users/{owner['id']}/payments", headers=admin["headers"])
    assert again.json()[0]["status"] == "RECEIVED"
