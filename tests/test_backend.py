import asyncio
import os
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import httpx
from sqlalchemy import text

from backend.api import create_app, reader
from backend.benchmark import sample
from backend.config import Host, Registry
from backend.store import utcnow
from backend.workers import MAX_BYTES

TOKEN = "a" * 40
HEADERS = {"Authorization": f"Bearer {TOKEN}"}


class BackendTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.dict(os.environ, {
            "A_TOKEN": TOKEN, "B_TOKEN": "b" * 40, "FIREBASE_PROJECT_ID": "",
        }))
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(tmp) / "data.db"
        self.config = Registry(hosts=[
            Host(id="alpha", token_env="A_TOKEN"),
            Host(id="beta", token_env="B_TOKEN"),
        ])
        self.app = create_app(self.config, self.path)
        await self.enterAsyncContext(self.app.router.lifespan_context(self.app))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app), base_url="http://test"))
        self.app.dependency_overrides[reader] = lambda: None
        self.prefix = "/api/v1/hosts/alpha"
        self.record = sample("alpha", utcnow())

    async def send(self, data):
        return await self.client.post(self.prefix + "/samples", headers=HEADERS, json=data)

    async def test_concurrent_retries_commit_once(self):
        responses = await asyncio.gather(*(self.send(self.record) for _ in range(12)))
        self.assertEqual(sorted(r.status_code for r in responses), [200] * 11 + [201])
        self.assertEqual((await self.send({**self.record, "changed": True})).status_code, 409)
        self.assertEqual(len((await self.client.get(self.prefix + "/history")).json()), 1)

    async def test_order_pagination_and_fleet(self):
        older = sample("alpha", utcnow() - timedelta(seconds=90))
        await self.send(self.record)
        await self.send(older)
        latest = (await self.client.get(self.prefix + "/latest")).json()
        page = await self.client.get(self.prefix + "/history", params={"before": latest["timestamp"]})
        self.assertEqual(page.json(), [older])
        self.assertEqual((await self.client.get(self.prefix + "/history?limit=101")).status_code, 422)
        hosts = (await self.client.get("/api/v1/hosts")).json()
        self.assertEqual([row["stale"] for row in hosts], [False, True])
        self.assertNotIn("token", str(hosts))
        self.assertEqual((await self.client.get("/api/v1/hosts/beta/latest")).status_code, 404)

    async def test_series_is_time_bounded_averaged_and_host_scoped(self):
        now = utcnow().replace(microsecond=0)
        for age, cpu in [(10, 40), (3700, 100), (11, 20), (90, 0)]:
            row = sample("alpha", now - timedelta(seconds=age))
            row["cpu"]["usage"]["overall"] = cpu
            if age == 10:
                row["storage"]["volumes"] = [{"size": {"percentage": 75}, "smart": {}}]
            await self.send(row)
        await self.app.state.store.insert("beta", sample("beta", now))
        with patch("backend.store.utcnow", return_value=now):
            series = (await self.client.get(self.prefix + "/series")).json()
            day = (await self.client.get(self.prefix + "/series?minutes=1440")).json()
        self.assertEqual([point["cpu"] for point in series], [0, 30])
        self.assertEqual([point["memory"] for point in series], [50, 50])
        self.assertEqual([point["disk"] for point in series], [None, 75])
        self.assertEqual(sum(point["count"] for point in day), 4)
        self.assertLess(series[1]["first"], series[1]["timestamp"])
        self.assertEqual((await self.client.get(self.prefix + "/series?minutes=1441")).status_code, 422)
        self.assertEqual((await self.client.get("/api/v1/hosts/missing/series")).status_code, 404)
        self.app.dependency_overrides.clear()
        self.assertEqual((await self.client.get(self.prefix + "/series")).status_code, 401)

    async def test_series_limits_dense_history_to_120_points(self):
        now = utcnow().replace(microsecond=0)
        store = self.app.state.store
        for i in range(241):
            await store.insert("alpha", sample("alpha", now - timedelta(seconds=i * 15)))
        with patch("backend.store.utcnow", return_value=now):
            points = await store.series("alpha", 60)
        self.assertEqual(len(points), 120)
        self.assertEqual(sum(p["count"] for p in points), 241)
        self.assertEqual(points[-1]["timestamp"], now.isoformat(timespec="microseconds"))

    async def test_fleet_staleness_boundary_and_recovery(self):
        now = utcnow().replace(microsecond=0)
        await self.send(sample("alpha", now - timedelta(seconds=90)))
        with patch("backend.api.utcnow", return_value=now):
            self.assertFalse((await self.client.get("/api/v1/hosts")).json()[0]["stale"])
        with patch("backend.api.utcnow", return_value=now + timedelta(seconds=1)):
            self.assertTrue((await self.client.get("/api/v1/hosts")).json()[0]["stale"])
            await self.send(sample("alpha", now))
            self.assertFalse((await self.client.get("/api/v1/hosts")).json()[0]["stale"])

    async def test_host_scope_and_invalid_data(self):
        response = await self.client.post("/api/v1/hosts/beta/samples", headers=HEADERS, json=self.record)
        self.assertEqual(response.status_code, 401)
        self.assertEqual((await self.send({})).status_code, 422)
        broken = {**self.record, "storage": {"volumes": [{}]}}
        self.assertEqual((await self.send(broken)).status_code, 422)
        self.assertEqual((await self.send(sample("alpha", utcnow() + timedelta(days=1)))).status_code, 422)
        self.assertEqual((await self.send({**self.record, "padding": "x" * MAX_BYTES})).status_code, 413)
        self.assertEqual((await self.client.get(self.prefix + "/history")).json(), [])

    async def test_reader_roles(self):
        self.app.dependency_overrides.clear()
        self.assertEqual((await self.client.get("/api/v1/hosts")).status_code, 401)
        with patch.object(self.app.state, "firebase", object()), patch("backend.api.auth.verify_id_token") as verify:
            for role, expected in (("helpdesk", 403), ("viewer", 200), ("admin", 200), (None, 403)):
                verify.return_value = {"role": role}
                result = await self.client.get("/api/v1/hosts", headers=HEADERS)
                self.assertEqual(result.status_code, expected)

    async def test_retention_and_restart(self):
        await self.send(self.record)
        store = self.app.state.store
        async with store.engine.begin() as conn:
            await conn.execute(text("INSERT INTO samples VALUES ('alpha','2000','2000','{}')"))
        await store.close()
        await store.start()
        self.assertEqual(await store.history("alpha", 10), [self.record])

    async def test_worker_retries_transient_failure_and_stops(self):
        calls = []
        success = asyncio.Event()

        async def handler(request):
            calls.append(request.headers["Authorization"])
            if len(calls) == 1:
                return httpx.Response(503)
            success.set()
            return httpx.Response(200, json=self.record)

        host = Host(id="alpha", token_env="A_TOKEN", url="https://alpha.invalid/api/server-info")
        app = create_app(Registry(hosts=[host]), self.path, httpx.MockTransport(handler))
        with patch("backend.workers.random.uniform", return_value=0):
            async with app.router.lifespan_context(app):
                await asyncio.wait_for(success.wait(), timeout=3)
                await asyncio.wait_for(app.state.poller.queue.join(), timeout=3)
                self.assertEqual(await app.state.store.history("alpha", 1), [self.record])
                self.assertEqual(calls, ["Bearer " + TOKEN] * 2)
        self.assertTrue(all(task.done() for task in app.state.poller.tasks))

    async def test_worker_capacity_and_failure_isolation(self):
        active = peak = 0
        hosts = []
        for i in range(6):
            os.environ[f"TEST_{i}"] = str(i) * 40
            hosts.append(Host(id=f"node-{i}", token_env=f"TEST_{i}", url=f"https://n{i}.invalid"))
        complete = asyncio.Event()
        finished = 0

        async def handler(request):
            nonlocal active, peak, finished
            active += 1
            peak = max(peak, active)
            await asyncio.sleep(0.02)
            active -= 1
            finished += 1
            if finished == len(hosts):
                complete.set()
            return httpx.Response(401 if request.url.host == "n0.invalid" else 200, json=self.record)

        app = create_app(Registry(hosts=hosts, concurrency=2), self.path, httpx.MockTransport(handler))
        with patch("backend.workers.random.uniform", return_value=0):
            async with app.router.lifespan_context(app):
                await asyncio.wait_for(complete.wait(), timeout=4)
                await asyncio.wait_for(app.state.poller.queue.join(), timeout=3)
                self.assertEqual(peak, 2)
                self.assertEqual(app.state.poller.state["node-0"].failures, 1)
                self.assertEqual(len(await app.state.store.history("node-5", 1)), 1)

    async def test_invalid_registry_fails_closed(self):
        with self.assertRaises(ValueError):
            Registry(hosts=self.config.hosts * 2)
        with self.assertRaises(ValueError):
            Host(id="alpha", token_env="A_TOKEN", url="http://remote.invalid")
        with patch.dict(os.environ, {"B_TOKEN": TOKEN}):
            with self.assertRaises(ValueError):
                self.config.credentials()
