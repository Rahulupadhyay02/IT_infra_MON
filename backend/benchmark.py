"""Offline ASGI and SQLite load check. Never opens a network listener."""

import argparse
import asyncio
import os
import secrets
import tempfile
import time
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import httpx

from .api import create_app, reader
from .config import Host, Registry
from .store import utcnow


def sample(host, stamp):
    return {
        "timestamp": stamp.isoformat(),
        "systemInfo": {"basics": {"hostname": host, "os": {"uptime": "1h"}, "hardware": {}}},
        "cpu": {"hardware": {"cores": 2}, "usage": {"overall": 25, "loadAverages": {"1min": 0, "5min": 0, "15min": 0}}},
        "memory": {"physical": {"total": 1024, "used": 512}, "swap": {"total": 0},
                   "virtualMemory": {"total": 1024}},
        "network": {"connections": {"total": 1, "established": 1}, "dns": {"responseTime": 25, "servers": []}},
        "processes": {"summary": {"total": 1}, "topProcesses": {"cpu": [], "memory": []}},
        "storage": {"volumes": []},
        "firewall": {"domain": "UNKNOWN"},
    }


async def run(count, rounds):
    hosts = [Host(id=f"host-{i}", token_env=f"LOAD_{i}") for i in range(count)]
    secrets_by_env = {host.token_env: secrets.token_urlsafe(32) for host in hosts}
    limits = Registry(hosts=hosts, concurrency=8)
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, secrets_by_env | {"FIREBASE_PROJECT_ID": ""}):
        app = create_app(limits, Path(tmp) / "bench.db")
        app.dependency_overrides[reader] = lambda: None  # only this in-process test instance
        async with app.router.lifespan_context(app), httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            latency = []
            gate = asyncio.Semaphore(16)
            start_time = utcnow() - timedelta(seconds=rounds)

            async def cycle(host, index):
                async with gate:
                    stamp = start_time + timedelta(seconds=index)
                    start = time.perf_counter()
                    prefix = f"/api/v1/hosts/{host.id}"
                    result = await client.post(
                        prefix + "/samples", json=sample(host.id, stamp),
                        headers={"Authorization": "Bearer " + secrets_by_env[host.token_env]})
                    result.raise_for_status()
                    if result.status_code != 201:
                        raise RuntimeError("Expected a new sample")
                    latency.append((time.perf_counter() - start) * 1000)
                    latest = (await client.get(prefix + "/latest")).raise_for_status().json()
                    if latest["systemInfo"]["basics"]["hostname"] != host.id:
                        raise RuntimeError("Host mismatch")

            start = time.perf_counter()
            for i in range(rounds):
                await asyncio.gather(*(cycle(host, i) for host in hosts))
            elapsed = time.perf_counter() - start
            for host in hosts:
                if len(await app.state.store.history(host.id, rounds)) != rounds:
                    raise RuntimeError("Missing samples")
            print(f"{count} hosts | {len(latency)} writes + {len(latency)} reads | "
                  f"{elapsed:.3f}s | {len(latency)/elapsed:.1f} pairs/s | "
                  f"write p95 {sorted(latency)[(len(latency)*95-1)//100]:.1f} ms")


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--hosts", type=int, default=100)
    args.add_argument("--rounds", type=int, default=5)
    opts = args.parse_args()
    if not 1 <= opts.hosts <= 1000 or not 1 <= opts.rounds <= 100:
        args.error("Use 1–1000 hosts and 1–100 rounds")
    asyncio.run(run(opts.hosts, opts.rounds))
