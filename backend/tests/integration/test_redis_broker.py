"""RedisBroker against the real Redis-compatible service (isolated key prefix)."""

import asyncio
import uuid

import pytest

from app.core.redis import RedisBroker

pytestmark = pytest.mark.integration


@pytest.fixture
async def broker(base_settings):
    b = RedisBroker(base_settings.model_copy(update={"redis_key_prefix": f"laconic-test-{uuid.uuid4().hex[:8]}"}))
    try:
        await asyncio.wait_for(b.ping(), 5)
    except Exception as exc:
        pytest.skip(f"Redis not reachable: {exc}")
    yield b
    await b.close()


async def test_pubsub_roundtrip(broker):
    received = []

    async def listen(ready: asyncio.Event):
        async with broker.subscribe("chan") as it:
            ready.set()
            async for msg in it:
                received.append(msg)
                if len(received) == 3:
                    return

    ready = asyncio.Event()
    task = asyncio.create_task(listen(ready))
    await ready.wait()
    await asyncio.sleep(0.2)
    for i in range(3):
        await broker.publish("chan", {"i": i})
    await asyncio.wait_for(task, 10)
    assert [m["i"] for m in received] == [0, 1, 2]


async def test_queue_lease_and_rate_window(broker):
    await broker.push("q", {"a": 1})
    await broker.push("q", {"a": 2})
    assert await broker.queue_length("q") == 2
    assert (await broker.pop("q", 1))["a"] == 1
    assert (await broker.pop("q", 1))["a"] == 2
    assert await broker.pop("q", 1) is None

    assert await broker.set_if_absent("lease", "me", 5) is True
    assert await broker.set_if_absent("lease", "other", 5) is False
    assert await broker.get("lease") == "me"
    await broker.delete("lease")
    assert await broker.get("lease") is None

    counts = [await broker.incr_window("rl", 60) for _ in range(5)]
    assert counts == [1, 2, 3, 4, 5]
