"""Fixed worker pool. A host is scheduled again only after its current poll finishes."""

import asyncio
import json
import logging
import random
from dataclasses import dataclass

import httpx
from sqlalchemy.exc import OperationalError

log = logging.getLogger(__name__)
MAX_BYTES = 512 * 1024


@dataclass
class PollState:
    failures: int = 0
    last_error: str | None = None


class Poller:
    def __init__(self, registry, tokens, store, client):
        self.registry = registry
        self.tokens = tokens
        self.store = store
        self.client = client
        self.state = {host.id: PollState() for host in registry.hosts}
        self.queue = asyncio.Queue(maxsize=registry.concurrency)
        self.tasks = []

    async def fetch(self, host):
        token = self.tokens[host.id].get_secret_value()
        headers = {"Authorization": f"Bearer {token}"}
        async with asyncio.timeout(65), self.client.stream("GET", host.url, headers=headers) as response:
            response.raise_for_status()
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > MAX_BYTES:
                    raise ValueError("Snapshot too large")
                body.extend(chunk)
            return json.loads(body)

    async def poll(self, host):
        state = self.state[host.id]
        for attempt in range(3):
            try:
                sample = await self.fetch(host)
                break
            except (httpx.TransportError, TimeoutError, httpx.HTTPStatusError) as exc:
                if isinstance(exc, httpx.HTTPStatusError):
                    status = exc.response.status_code
                    if status < 500 and status not in (408, 429):
                        raise
                if attempt == 2:
                    raise
                await asyncio.sleep(random.uniform(0.1, 0.5) * 2 ** attempt)
        # A transient database error retries the same capture, not the Windows probe.
        for attempt in range(3):
            try:
                await self.store.insert(host.id, sample)
                state.failures = 0
                state.last_error = None
                return
            except OperationalError:
                if attempt == 2:
                    raise
                await asyncio.sleep(0.2 * 2 ** attempt)

    async def worker(self):
        while True:
            host, done = await self.queue.get()
            try:
                await self.poll(host)
            except Exception as exc:
                state = self.state[host.id]
                state.failures += 1
                state.last_error = type(exc).__name__
                log.warning("Poll failed for %s (%s)", host.id, state.last_error)
            finally:
                done.set()
                self.queue.task_done()

    async def schedule(self, host):
        loop = asyncio.get_running_loop()
        await asyncio.sleep(random.uniform(0, min(5, host.interval / 4)))
        while True:
            started = loop.time()
            done = asyncio.Event()
            await self.queue.put((host, done))
            await done.wait()
            failures = self.state[host.id].failures
            period = host.interval * 2 ** min(failures, 3)
            await asyncio.sleep(max(1, period - (loop.time() - started)))

    async def watch(self):
        while True:
            await asyncio.sleep(5)
            try:
                await self.store.check_offline()
            except Exception as exc:
                log.warning("Offline check failed (%s)", type(exc).__name__)

    async def expire(self):
        while True:
            await asyncio.sleep(3600)
            try:
                await self.store.prune()
            except Exception as exc:
                log.warning("Retention failed (%s)", type(exc).__name__)

    def start(self):
        self.tasks = [asyncio.create_task(self.expire())]
        hosts = [host for host in self.registry.hosts if host.url]
        for _ in range(min(len(hosts), self.registry.concurrency)):
            self.tasks.append(asyncio.create_task(self.worker()))
        self.tasks.extend(asyncio.create_task(self.schedule(host)) for host in hosts)

    async def stop(self):
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
