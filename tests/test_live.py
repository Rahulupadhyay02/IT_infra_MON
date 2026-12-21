import asyncio
import json
import os
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import text
from starlette.websockets import WebSocketDisconnect

from backend.api import create_app, reader
from backend.benchmark import sample
from backend.config import Host, Registry
from backend.events import Notifier
from backend.live import Live
from backend.store import Store, utcnow

TOKEN = "x" * 40
HEADERS = {"Authorization": "Bearer " + TOKEN}


def registry():
    return Registry(hosts=[Host(id="alpha", token_env="FIXTURE_TOKEN")])


class StreamTests(unittest.TestCase):
    def test_socket_requires_reader_and_only_sends_invalidations(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {
            "FIXTURE_TOKEN": TOKEN, "FIREBASE_PROJECT_ID": "",
        }):
            app = create_app(registry(), Path(root) / "test.db")
            with TestClient(app) as client, patch.object(app.state, "firebase", object()), patch(
                "backend.api.auth.verify_id_token"
            ) as verify:
                with self.assertRaises(WebSocketDisconnect):
                    with client.websocket_connect("/api/v1/live", headers={"origin": "https://other.invalid"}):
                        self.fail("unexpected cross-origin connection")
                verify.return_value = {"role": "helpdesk"}
                with client.websocket_connect("/api/v1/live") as socket:
                    socket.send_text("denied")
                    self.assertEqual(socket.receive()["code"], 4403)
                verify.return_value = {"role": "viewer"}
                with client.websocket_connect("/api/v1/live") as socket:
                    socket.send_text("fixture")
                    self.assertEqual(socket.receive_json(), {"type": "ready"})
                    response = client.post("/api/v1/hosts/alpha/samples", json=sample("alpha", utcnow()), headers=HEADERS)
                    self.assertEqual(response.status_code, 201)
                    self.assertEqual(socket.receive_json(), {"type": "refresh"})
                verify.assert_called_with("fixture", app=app.state.firebase)


class AlertTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.root = self.enterContext(tempfile.TemporaryDirectory())
        self.store = Store(Path(self.root) / "events.db", 7, intervals={"alpha": 30}, deliver=True)
        await self.store.start()
        self.addAsyncCleanup(self.store.close)
        self.now = utcnow()

    async def hot(self, age=10):
        row = sample("alpha", self.now - timedelta(seconds=age))
        row["cpu"]["usage"]["overall"] = 95
        return await self.store.insert("alpha", row)

    async def test_dedupe_late_capture_missing_measurement_and_recovery(self):
        await self.hot()
        self.assertFalse(await self.hot())
        await self.hot(5)
        await self.store.insert("alpha", sample("alpha", self.now - timedelta(seconds=20)))
        self.assertEqual(len(await self.store.notifications("alpha")), 1)
        await self.store.insert("alpha", sample("alpha", self.now))
        changes = await self.store.notifications("alpha")
        self.assertEqual([r["transition"] for r in changes], ["resolved", "opened"])
        self.assertEqual(await self.store.notifications("beta"), [])
        row = sample("alpha", self.now + timedelta(seconds=1))
        row["storage"]["volumes"] = [{"size": {"percentage": 95}, "smart": {}}]
        await self.store.insert("alpha", row)
        await self.store.insert("alpha", sample("alpha", self.now + timedelta(seconds=2)))
        self.assertEqual((await self.store.notifications("alpha"))[0]["transition"], "opened")

    async def test_offline_without_browser_and_recovery(self):
        await self.store.insert("alpha", sample("alpha", self.now))
        with patch("backend.store.utcnow", return_value=self.now + timedelta(seconds=95)):
            await self.store.check_offline()
            await self.store.check_offline()
            await self.store.insert("alpha", sample("alpha", self.now + timedelta(seconds=95)))
        changes = await self.store.notifications("alpha")
        self.assertEqual(sorted(r["transition"] for r in changes), ["opened", "resolved"])
        self.assertTrue(all(r["rule"] == "offline" for r in changes))

    async def test_retry_same_id_and_expired_lease(self):
        await self.hot()
        requests = []
        async def handler(request):
            requests.append(request)
            return httpx.Response(503 if len(requests) == 1 else 204)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            worker = Notifier(self.store, client, "https://test.invalid", "private")
            claims = await asyncio.gather(worker.claim(), worker.claim())
            self.assertEqual(sum(j is not None for j in claims), 1)
            await self.store.close()
            await self.store.start()
            for _ in range(2):
                async with self.store.write() as db:
                    await db.execute(text("UPDATE notifications SET due=0"))
                self.assertTrue(await worker.once())
            self.assertFalse(await worker.once())
        self.assertEqual(requests[0].headers["Idempotency-Key"], requests[1].headers["Idempotency-Key"])
        self.assertEqual(set(json.loads(requests[0].content)), {"id","host","rule","transition","occurred"})
        self.assertEqual((await self.store.notifications("alpha"))[0]["delivery"], "sent")

    async def test_terminal_failure_and_disabled_delivery(self):
        await self.hot()
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(400))) as client:
            self.assertFalse(await Notifier(self.store, client, None).once())
            worker = Notifier(self.store, client, "https://test.invalid")
            for _ in range(5):
                async with self.store.write() as db:
                    await db.execute(text("UPDATE notifications SET due=0"))
                await worker.once()
            self.assertFalse(await worker.once())
        self.assertEqual((await self.store.notifications("alpha"))[0]["delivery"], "failed")

    async def test_cache_outage_uses_sql(self):
        await self.hot()
        live = Live("redis://127.0.0.1:1")
        self.addAsyncCleanup(live.close)
        self.assertEqual((await live.series(self.store, "alpha", 60))[0]["cpu"], 95)
        self.assertGreater(live.errors, 0)

    @unittest.skipUnless(os.getenv("TEST_REDIS_URL"), "requires disposable Redis")
    async def test_cache_hit_invalidation_and_cross_process_signal(self):
        a, b = [Live(os.environ["TEST_REDIS_URL"]) for _ in range(2)]
        for live in (a, b):
            live.start()
            self.addAsyncCleanup(live.close)
        wake = asyncio.Event()
        b.listeners.add(wake)
        await self.hot()
        await a.series(self.store, "alpha", 60)
        self.assertEqual((await b.series(self.store, "alpha", 60))[0]["cpu"], 95)
        self.assertEqual(b.hits, 1)
        await self.hot(20)
        self.assertEqual((await b.series(self.store, "alpha", 60))[0]["count"], 2)
        self.assertEqual(b.misses, 1)
        a.changed()
        await asyncio.wait_for(wake.wait(), 4)

    @unittest.skipUnless(os.getenv("TEST_POSTGRES_URL"), "requires disposable PostgreSQL")
    async def test_postgres(self):
        store = Store(None, 7, url=os.environ["TEST_POSTGRES_URL"], deliver=True)
        self.addAsyncCleanup(store.close)
        await store.start()
        host = "pg-" + uuid4().hex
        row = sample(host, self.now)
        row["cpu"]["usage"]["overall"] = 95
        self.assertTrue(await store.insert(host, row))
        self.assertFalse(await store.insert(host, row))
        await store.insert(host, sample(host, self.now - timedelta(seconds=10)))
        self.assertEqual((await store.history(host, 1))[0], row)
        self.assertEqual(sum(p["count"] for p in await store.series(host, 60)), 2)
        self.assertEqual(len(await store.notifications(host)), 1)
        if os.getenv("NATIVE_POSTGRES"):
            newer = sample(host, self.now + timedelta(seconds=5))
            outcomes = await asyncio.gather(*(store.insert(host, newer) for _ in range(8)))
            self.assertEqual(sum(outcomes), 1)
            self.assertEqual(len(await store.notifications(host)), 2)
            worker = Notifier(store, None, "https://test.invalid")
            claimed = await asyncio.gather(worker.claim(), worker.claim())
            self.assertEqual(len({row["id"] for row in claimed}), 2)

