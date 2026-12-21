"""Lossy invalidation signals. The database stays authoritative on every cache miss."""

import asyncio
import json
from contextlib import suppress

from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy import text


class Live:
    def __init__(self, url=None):
        self.redis = Redis.from_url(url, socket_connect_timeout=.5, socket_timeout=2,
                                    decode_responses=True, max_connections=16) if url else None
        self.listeners = set()
        self.pending = asyncio.Event()
        self.hits = self.misses = self.errors = 0
        self.tasks = []

    def changed(self):
        self.pending.set()

    def signal(self):
        for listener in self.listeners:
            listener.set()

    async def broadcast(self):
        while True:
            await self.pending.wait()
            await asyncio.sleep(.35)
            self.pending.clear()
            self.signal()
            if self.redis:
                try:
                    await self.redis.publish("monitor:v1:changes", "refresh")
                except RedisError:
                    self.errors += 1

    async def subscribe(self):
        while True:
            try:
                async with self.redis.pubsub() as stream:
                    await stream.subscribe("monitor:v1:changes")
                    while True:
                        msg = await stream.get_message(ignore_subscribe_messages=True, timeout=1)
                        if msg:
                            self.signal()
            except RedisError:
                self.errors += 1
                await asyncio.sleep(3)

    async def series(self, store, host, minutes):
        if not self.redis:
            return await store.series(host, minutes)
        async with store.engine.connect() as conn:
            revision = await conn.scalar(text(
                "SELECT revision FROM monitor_state WHERE host=:host"), {"host": host})
        if not revision:
            return []
        key = f"monitor:v1:chart:{host}:{minutes}:{revision}"
        try:
            async with asyncio.timeout(.4):
                cached = await self.redis.get(key)
            if cached:
                result = json.loads(cached)
                if isinstance(result, list):
                    self.hits += 1
                    return result
        except (RedisError, ValueError, TimeoutError):
            self.errors += 1
        self.misses += 1
        result = await store.series(host, minutes)
        try:
            async with asyncio.timeout(.4):
                await self.redis.set(key, json.dumps(result, default=float), ex=10)
        except (RedisError, TimeoutError):
            self.errors += 1
        return result

    def start(self):
        self.tasks.append(asyncio.create_task(self.broadcast()))
        if self.redis:
            self.tasks.append(asyncio.create_task(self.subscribe()))

    async def close(self):
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        if self.redis:
            with suppress(RedisError):
                await self.redis.aclose()

