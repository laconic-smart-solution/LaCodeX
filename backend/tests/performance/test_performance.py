"""Performance / load smoke tests.

These run against the real PostgreSQL schema (``laconic_test``), the real Redis
service (for the broker test) and real OS processes. Claude Code is replaced by
``FakeAgentClientFactory`` so the numbers measure *our* orchestration overhead,
not model latency. Thresholds are deliberately generous: the goal is to catch
regressions (lost/duplicated events, serialization bottlenecks, leaked
processes), not to benchmark hardware. Measured numbers are printed (``-s``).
"""

from __future__ import annotations

import asyncio
import os
import sys
import time
import uuid

import pytest

from app.core.redis import RedisBroker
from app.runtime.provider import CommandSpec, ResourceLimits
from tests.conftest import wait_for

pytestmark = pytest.mark.performance


def _report(name: str, count: int, seconds: float) -> None:
    print(f"\n[perf] {name}: {count} in {seconds:.2f}s ({count / seconds:.1f}/s)")


async def test_concurrent_sessions_stream_complete_and_ordered(client, api, container):
    users = [await api.create_user(f"perf{i:02d}") for i in range(8)]
    sessions: list[tuple[dict, str]] = []
    for u in users:
        p = await api.project(u)
        for n in range(2):
            r = await client.post("/sessions", json={"project_id": p["id"], "title": f"s{n}"}, headers=u["headers"])
            assert r.status_code == 201, r.text
            sessions.append((u, r.json()["id"]))

    start = time.perf_counter()
    responses = await asyncio.gather(*[
        client.post(f"/sessions/{sid}/messages", json={"content": f"hello {sid[:6]}"}, headers=u["headers"])
        for u, sid in sessions
    ])
    assert all(r.status_code == 202 for r in responses), [r.text for r in responses if r.status_code != 202]

    async def all_done():
        states = await asyncio.gather(*[client.get(f"/sessions/{sid}", headers=u["headers"]) for u, sid in sessions])
        return all(s.json()["status"] == "COMPLETED" and s.json()["turn_count"] == 1 for s in states)

    await wait_for(all_done, timeout=60, interval=0.2)
    _report("concurrent agent turns (16 sessions / 8 users)", len(sessions), time.perf_counter() - start)

    for u, sid in sessions:
        events = (await client.get(f"/sessions/{sid}/events", headers=u["headers"])).json()
        seqs = [e["sequence"] for e in events]
        assert seqs == list(range(1, len(seqs) + 1)), f"gap or duplicate in {sid}"
        assert sum(e["type"] == "session_completed" for e in events) == 1


async def test_event_sequencing_under_contention(client, api, container):
    u = await api.create_user("seqload")
    p = await api.project(u)
    sid = (await client.post("/sessions", json={"project_id": p["id"]}, headers=u["headers"])).json()["id"]
    events = container.events
    n = 300
    start = time.perf_counter()
    results = await asyncio.gather(*[events.emit(uuid.UUID(sid), "system", {"i": i}) for i in range(n)])
    _report("concurrent persisted events on one session", n, time.perf_counter() - start)
    assert sorted(r["sequence"] for r in results) == list(range(1, n + 1))
    history = await events.history(uuid.UUID(sid), limit=1000)
    assert [e["sequence"] for e in history] == list(range(1, n + 1))


async def test_api_read_load(client, api):
    u = await api.create_user("readload")
    for i in range(5):
        await api.project(u, name=f"P{i}")
    n = 200
    start = time.perf_counter()
    rs = await asyncio.gather(*[client.get("/projects", headers=u["headers"]) for _ in range(n)])
    elapsed = time.perf_counter() - start
    _report("concurrent authenticated GET /projects", n, elapsed)
    assert all(r.status_code == 200 and len(r.json()["items"] if isinstance(r.json(), dict) else r.json()) == 5
               for r in rs)
    assert elapsed < 60


async def test_redis_queue_and_pubsub_throughput(base_settings):
    broker = RedisBroker(base_settings.model_copy(update={"redis_key_prefix": f"laconic-perf-{uuid.uuid4().hex[:8]}"}))
    try:
        await asyncio.wait_for(broker.ping(), 5)
    except Exception as exc:
        pytest.skip(f"Redis not reachable: {exc}")
    try:
        n = 1000
        start = time.perf_counter()
        await asyncio.gather(*[broker.push("q", {"i": i}) for i in range(n)])
        got = []
        while len(got) < n:
            m = await broker.pop("q", timeout=2)
            assert m is not None
            got.append(m["i"])
        _report("redis push+pop", n, time.perf_counter() - start)
        assert sorted(got) == list(range(n))

        received: list[int] = []
        ready = asyncio.Event()

        async def listen():
            async with broker.subscribe("events") as it:
                ready.set()
                async for msg in it:
                    received.append(msg["i"])
                    if len(received) == 500:
                        return

        task = asyncio.create_task(listen())
        await ready.wait()
        await asyncio.sleep(0.2)
        start = time.perf_counter()
        for i in range(500):
            await broker.publish("events", {"i": i})
        await asyncio.wait_for(task, 20)
        _report("redis publish->subscribe (ordered)", 500, time.perf_counter() - start)
        assert received == list(range(500)), "pub/sub preserves publish order on one channel"
    finally:
        await broker.delete("q")
        await broker.close()


async def test_process_management_spawn_and_reap(container, tmp_path):
    runtime = container.runtime
    limits = ResourceLimits(cpu_limit=1.0, memory_limit_mb=256, max_processes=8)
    env = {k: v for k, v in os.environ.items() if k.upper() in ("SYSTEMROOT", "PATH", "TEMP", "TMP")}
    n = 20
    start = time.perf_counter()
    procs = await asyncio.gather(*[
        runtime.spawn_command(CommandSpec([sys.executable, "-c", f"print({i})"], tmp_path, env, limits, stdin=False))
        for i in range(n)
    ])
    outputs = await asyncio.gather(*[p.process.communicate() for p in procs])
    _report("spawn+wait short commands under job objects", n, time.perf_counter() - start)
    assert sorted(int(o[0].strip()) for o in outputs) == list(range(n))
    assert all(p.process.returncode == 0 for p in procs)
    if sys.platform == "win32":
        assert all(p.metadata["job_assigned"] for p in procs)

    # Long-running commands are killed together with their whole job.
    sleepers = await asyncio.gather(*[
        runtime.spawn_command(CommandSpec([sys.executable, "-c", "import time; time.sleep(60)"], tmp_path, env,
                                          limits, stdin=False))
        for _ in range(5)
    ])
    start = time.perf_counter()
    await asyncio.gather(*[p.kill() for p in sleepers])
    await asyncio.wait_for(asyncio.gather(*[p.process.wait() for p in sleepers]), 15)
    _report("kill long-running commands", 5, time.perf_counter() - start)
    assert all(p.process.returncode is not None for p in sleepers)
