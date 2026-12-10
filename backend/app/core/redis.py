"""Redis-backed coordination primitives with an in-memory equivalent for tests.

The ``Broker`` interface covers what the application needs from Redis:
pub/sub fan-out of session events and commands across API processes,
short-lived keys (locks/ownership/leases) and counters (rate limiting).
"""

from __future__ import annotations

import asyncio
import json
import time
from abc import ABC, abstractmethod
from collections import defaultdict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import redis.asyncio as aioredis

from app.core.config import Settings


class Subscription(ABC):
    @abstractmethod
    def __aiter__(self) -> AsyncIterator[dict[str, Any]]: ...


class Broker(ABC):
    @abstractmethod
    async def publish(self, channel: str, message: dict[str, Any]) -> None: ...

    @abstractmethod
    def subscribe(self, channel: str) -> Any:
        """Async context manager yielding an async iterator of messages."""

    @abstractmethod
    async def set_if_absent(self, key: str, value: str, ttl_seconds: int) -> bool: ...

    @abstractmethod
    async def get(self, key: str) -> str | None: ...

    @abstractmethod
    async def set(self, key: str, value: str, ttl_seconds: int | None = None) -> None: ...

    @abstractmethod
    async def delete(self, key: str) -> None: ...

    @abstractmethod
    async def expire(self, key: str, ttl_seconds: int) -> None: ...

    @abstractmethod
    async def incr_window(self, key: str, window_seconds: int) -> int: ...

    @abstractmethod
    async def push(self, queue: str, message: dict[str, Any]) -> None:
        """Append to a FIFO queue (durable until popped, unlike pub/sub)."""

    @abstractmethod
    async def pop(self, queue: str, timeout: float) -> dict[str, Any] | None: ...

    @abstractmethod
    async def queue_length(self, queue: str) -> int: ...

    @abstractmethod
    async def ping(self) -> bool: ...

    async def close(self) -> None:  # pragma: no cover - default no-op
        return None


class RedisBroker(Broker):
    def __init__(self, settings: Settings) -> None:
        self.prefix = settings.redis_key_prefix
        # Blocking pool: under load callers wait (up to socket timeout) for a free connection
        # instead of failing with "Too many connections".
        pool = aioredis.BlockingConnectionPool(
            max_connections=settings.redis_max_connections,
            timeout=10,
            host=settings.redis_host,
            port=settings.redis_port,
            password=settings.redis_password.get_secret_value() if settings.redis_password else None,
            db=settings.redis_db,
            decode_responses=True,
            socket_timeout=10,
            socket_connect_timeout=5,
            health_check_interval=30,
            **({"connection_class": aioredis.SSLConnection} if settings.redis_ssl else {}),
        )
        self.client = aioredis.Redis(connection_pool=pool)

    def _k(self, key: str) -> str:
        return f"{self.prefix}:{key}"

    async def publish(self, channel: str, message: dict[str, Any]) -> None:
        await self.client.publish(self._k(channel), json.dumps(message, default=str))

    @asynccontextmanager
    async def subscribe(self, channel: str):
        pubsub = self.client.pubsub(ignore_subscribe_messages=True)
        await pubsub.subscribe(self._k(channel))

        async def _iter() -> AsyncIterator[dict[str, Any]]:
            while True:
                msg = await pubsub.get_message(timeout=1.0)
                if msg is None:
                    continue
                if msg.get("type") == "message":
                    yield json.loads(msg["data"])

        try:
            yield _iter()
        finally:
            await pubsub.unsubscribe()
            await pubsub.aclose()

    async def set_if_absent(self, key: str, value: str, ttl_seconds: int) -> bool:
        return bool(await self.client.set(self._k(key), value, nx=True, ex=ttl_seconds))

    async def get(self, key: str) -> str | None:
        return await self.client.get(self._k(key))

    async def set(self, key: str, value: str, ttl_seconds: int | None = None) -> None:
        await self.client.set(self._k(key), value, ex=ttl_seconds)

    async def delete(self, key: str) -> None:
        await self.client.delete(self._k(key))

    async def expire(self, key: str, ttl_seconds: int) -> None:
        await self.client.expire(self._k(key), ttl_seconds)

    async def incr_window(self, key: str, window_seconds: int) -> int:
        bucket = int(time.time() // window_seconds)
        k = self._k(f"{key}:{bucket}")
        async with self.client.pipeline(transaction=True) as pipe:
            pipe.incr(k)
            pipe.expire(k, window_seconds * 2)
            count, _ = await pipe.execute()
        return int(count)

    async def push(self, queue: str, message: dict[str, Any]) -> None:
        await self.client.rpush(self._k(queue), json.dumps(message, default=str))

    async def pop(self, queue: str, timeout: float) -> dict[str, Any] | None:
        item = await self.client.blpop([self._k(queue)], timeout=max(1, int(timeout)))
        return json.loads(item[1]) if item else None

    async def queue_length(self, queue: str) -> int:
        return int(await self.client.llen(self._k(queue)))

    async def ping(self) -> bool:
        return bool(await self.client.ping())

    async def close(self) -> None:
        await self.client.aclose()
        await self.client.connection_pool.disconnect()


class InMemoryBroker(Broker):
    """Single-process broker for unit tests and offline development."""

    def __init__(self) -> None:
        self._subs: dict[str, set[asyncio.Queue]] = defaultdict(set)
        self._kv: dict[str, tuple[str, float | None]] = {}
        self._queues: dict[str, asyncio.Queue] = defaultdict(asyncio.Queue)

    async def publish(self, channel: str, message: dict[str, Any]) -> None:
        data = json.loads(json.dumps(message, default=str))
        for q in list(self._subs.get(channel, ())):
            q.put_nowait(data)

    @asynccontextmanager
    async def subscribe(self, channel: str):
        q: asyncio.Queue = asyncio.Queue()
        self._subs[channel].add(q)

        async def _iter() -> AsyncIterator[dict[str, Any]]:
            while True:
                yield await q.get()

        try:
            yield _iter()
        finally:
            self._subs[channel].discard(q)

    def _alive(self, key: str) -> str | None:
        item = self._kv.get(key)
        if item is None:
            return None
        value, exp = item
        if exp is not None and exp < time.monotonic():
            self._kv.pop(key, None)
            return None
        return value

    async def set_if_absent(self, key: str, value: str, ttl_seconds: int) -> bool:
        if self._alive(key) is not None:
            return False
        self._kv[key] = (value, time.monotonic() + ttl_seconds)
        return True

    async def get(self, key: str) -> str | None:
        return self._alive(key)

    async def set(self, key: str, value: str, ttl_seconds: int | None = None) -> None:
        self._kv[key] = (value, time.monotonic() + ttl_seconds if ttl_seconds else None)

    async def delete(self, key: str) -> None:
        self._kv.pop(key, None)

    async def expire(self, key: str, ttl_seconds: int) -> None:
        if (v := self._alive(key)) is not None:
            self._kv[key] = (v, time.monotonic() + ttl_seconds)

    async def incr_window(self, key: str, window_seconds: int) -> int:
        k = f"{key}:{int(time.time() // window_seconds)}"
        current = int(self._alive(k) or 0) + 1
        self._kv[k] = (str(current), time.monotonic() + window_seconds * 2)
        return current

    async def push(self, queue: str, message: dict[str, Any]) -> None:
        self._queues[queue].put_nowait(json.loads(json.dumps(message, default=str)))

    async def pop(self, queue: str, timeout: float) -> dict[str, Any] | None:
        try:
            return await asyncio.wait_for(self._queues[queue].get(), timeout=timeout)
        except TimeoutError:
            return None

    async def queue_length(self, queue: str) -> int:
        return self._queues[queue].qsize()

    async def ping(self) -> bool:
        return True
