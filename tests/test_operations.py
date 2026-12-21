import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import create_app, reader
from backend.benchmark import sample
from backend.config import Host, Registry
from backend.migrate import migrate
from backend.store import Store, utcnow


class OperationsTests(unittest.TestCase):
    def test_metrics_access_and_readiness(self):
        registry = Registry(hosts=[Host(id="private-name", token_env="DEMO_TOKEN")])
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {
            "DEMO_TOKEN": "x" * 40, "FIREBASE_PROJECT_ID": "",
        }):
            app = create_app(registry, Path(root) / "ops.db")
            with TestClient(app) as client:
                self.assertEqual(client.get("/healthz").status_code, 200)
                self.assertEqual(client.get("/readyz").status_code, 200)
                self.assertEqual(client.get("/api/v1/metrics").status_code, 401)
                self.assertEqual(client.get("/api/v1/hosts/private-name/notifications").status_code, 401)
                app.dependency_overrides[reader] = lambda: None
                metrics = client.get("/api/v1/metrics")
                self.assertIn("monitor_waiting_hosts 1", metrics.text)
                self.assertNotIn("private-name", metrics.text)
                self.assertEqual(metrics.headers["Cache-Control"], "no-store")
                with patch.object(app.state.store.engine.sync_engine, "connect", side_effect=RuntimeError()):
                    self.assertEqual(client.get("/readyz").status_code, 503)
                    self.assertEqual(client.get("/healthz").status_code, 200)
                self.assertEqual(client.get("/api/v1/hosts/other/notifications").status_code, 404)


class MigrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_refuses_undelivered_queue_before_contacting_target(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "source.db"
            source = Store(path, 7, deliver=True)
            await source.start()
            row = sample("a", utcnow())
            row["cpu"]["usage"]["overall"] = 96
            await source.insert("a", row)
            await source.close()
            with self.assertRaisesRegex(ValueError, "Drain"):
                await migrate(path, "postgresql://localhost:1/test")

    @unittest.skipUnless(os.getenv("TEST_MIGRATION_URL"), "requires empty migration database")
    async def test_migration(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "original.db"
            source = Store(path, 7)
            await source.start()
            row = sample("alpha", utcnow())
            await source.insert("alpha", row)
            await source.close()
            # Simulate an existing Phase 4 installation.
            with sqlite3.connect(path) as db:
                db.execute("DROP TABLE notifications")
                db.execute("DROP TABLE monitor_state")
            db.close()
            original = path.read_bytes()
            url = os.environ["TEST_MIGRATION_URL"]
            result = await migrate(path, url)
            self.assertEqual(result, {"samples": 1})
            self.assertEqual(original, path.read_bytes())
            if os.getenv("NATIVE_POSTGRES"):
                dest = Store(None, 7, url=url)
                try:
                    self.assertEqual(await dest.history("alpha", 1), [row])
                    self.assertEqual((await dest.states())["alpha"]["captured"], row["timestamp"])
                finally:
                    await dest.close()
                with self.assertRaisesRegex(ValueError, "empty"):
                    await migrate(path, url)


class SQLiteRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_live_backup_and_offline_restore(self):
        from backend.backup import copy_verified
        with tempfile.TemporaryDirectory() as tmp:
            source, backup, restored = [Path(tmp) / f"{name}.db" for name in ("source", "snapshot", "recovered")]
            original = Store(source, 7)
            await original.start()
            row = sample("test", utcnow())
            row["cpu"]["usage"]["overall"] = 97
            try:
                await original.insert("test", row)
                self.assertEqual(copy_verified(source, backup), 1)
                with self.assertRaises(FileExistsError):
                    copy_verified(source, backup)
            finally:
                await original.close()
            self.assertEqual(copy_verified(backup, restored), 1)
            recovered = Store(restored, 7)
            await recovered.start()
            try:
                self.assertEqual(await recovered.history("test", 1), [row])
                self.assertEqual((await recovered.notifications("test"))[0]["rule"], "cpu")
            finally:
                await recovered.close()

