import uuid
from datetime import UTC
from decimal import Decimal
from types import SimpleNamespace

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.deps import current_user, get_db
from app.api.v1.admin import ManualTopUpIn, _payment_out
from app.billing.credits import credit_balance, manual_topup
from app.core.errors import ConflictError, NotFoundError
from app.main import create_app
from app.models import AuditLog, Base, BillingPayment, PricingSection, UsageRecord, User


@pytest.mark.parametrize("value", ["0", "-10", "2.005", "100001", "NaN", "Infinity"])
def test_invalid_manual_amount(value):
    with pytest.raises(ValidationError):
        ManualTopUpIn(amount=value, request_id=uuid.uuid4())


async def test_only_writers_can_credit_and_retries_return_one_receipt():
    engine = create_async_engine("sqlite+aiosqlite://")
    sessions = async_sessionmaker(engine)
    admin, recipient = uuid.uuid4(), uuid.uuid4()
    actor = SimpleNamespace(id=admin, permissions={"users:read"})

    async def database():
        async with sessions.begin() as db:
            yield db

    app = create_app()
    app.dependency_overrides[current_user] = lambda: actor
    app.dependency_overrides[get_db] = database
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all, tables=[
                User.__table__, BillingPayment.__table__, AuditLog.__table__, UsageRecord.__table__,
                PricingSection.__table__,
            ])
        async with sessions.begin() as db:
            for uid, name in [(admin, "admin"), (recipient, "user")]:
                db.add(User(id=uid, username=name, employee_id=name, display_name=name, email=name + "@example.com"))
        url = f"/api/v1/admin/users/{recipient}/manual-topups"
        payload = {"amount": "10.25", "request_id": str(uuid.uuid4())}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.post(url, json=payload)).status_code == 403
            actor.permissions.add("users:write")
            assert (await client.post(url, json={**payload, "received_by": str(recipient)})).status_code == 422
            first = await client.post(url, json=payload)
            assert first.status_code == 200
            assert first.json()["received_by"] == str(admin)
            assert first.json()["created_at"].endswith("Z")
            assert (await client.post(url, json=payload)).json() == first.json()
            assert (await client.post(url, json={**payload, "amount": "11.25"})).status_code == 409
        async with sessions.begin() as db:
            assert await credit_balance(db, recipient) == Decimal("10.25")
            audit = (await db.scalars(select(AuditLog))).one()
            assert audit.actor_id == admin and audit.resource_id == str(recipient)
            assert audit.details["reference"] == first.json()["reference"]
    finally:
        await engine.dispose()


async def test_manual_topup_receipt_retry_and_balance():
    engine = create_async_engine("sqlite+aiosqlite://")
    sessions = async_sessionmaker(engine)
    admin, recipient = uuid.uuid4(), uuid.uuid4()
    args = dict(user_id=recipient, admin_id=admin, request_id=uuid.uuid4(), amount=Decimal("10.00"))
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all, tables=[
                User.__table__, BillingPayment.__table__, AuditLog.__table__, UsageRecord.__table__,
                PricingSection.__table__,
            ])
        async with sessions.begin() as db:
            for uid, name in [(admin, "admin"), (recipient, "user")]:
                db.add(User(id=uid, username=name, employee_id=name, display_name=name, email=name + "@example.com"))
            await db.flush()
            assert await credit_balance(db, recipient) == 0
            receipt = await manual_topup(db, **args)
            assert receipt.kind == "manual_topup"
            assert receipt.status == "RECEIVED"
            assert receipt.received_by == admin
            assert receipt.paid_at is None
            reference = receipt.reference

        async with sessions.begin() as db:
            duplicate = await manual_topup(db, **args)
            assert duplicate.reference == reference
            out = _payment_out(duplicate)
            assert out.timezone == "UTC" and out.created_at.tzinfo == UTC
            assert out.amount == "10.00"
            assert await credit_balance(db, recipient) == Decimal("10.00")
            assert await credit_balance(db, admin) == 0
            assert await db.scalar(select(func.count()).select_from(AuditLog)) == 1
            with pytest.raises(ConflictError):
                await manual_topup(db, **{**args, "amount": Decimal("20.00")})
            with pytest.raises(NotFoundError):
                await manual_topup(db, **{**args, "user_id": uuid.uuid4()})
            await manual_topup(db, user_id=recipient, request_id=uuid.uuid4(), admin_id=None, amount=Decimal("2.25"))
            assert await credit_balance(db, recipient) == Decimal("12.25")
            db.add(BillingPayment(user_id=recipient, kind="credit", amount=Decimal("5.00"), label="pending",
                                  reference="pending", status="PAID", currency="USD"))
            await db.flush()
            assert await credit_balance(db, recipient) == Decimal("12.25")
    finally:
        await engine.dispose()
