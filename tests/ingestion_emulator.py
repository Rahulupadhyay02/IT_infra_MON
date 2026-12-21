"""Exercise the production Admin SDK options against only the demo database."""

import os
import unittest

from firebase_admin import db, delete_app, exceptions

from monitor_fetcher import initialize_database


class IngestionPermissions(unittest.TestCase):
    def test_fetcher_can_append_but_not_replace_or_read(self):
        self.assertEqual(os.environ.get("FIREBASE_DATABASE_EMULATOR_HOST"), "127.0.0.1:9000")
        app = initialize_database("http://127.0.0.1:9000/?ns=demo-infra-mon-default-rtdb")
        self.addCleanup(delete_app, app)
        sample = {
            "timestamp": "2026-01-01T12:00:00Z",
            "systemInfo": {"basics": {"hostname": "test"}},
            "cpu": {"usage": {"overall": 1}},
            "memory": {"physical": {"total": 100}},
            "network": {"connections": {"total": 0}},
            "storage": {"volumes": [{"device": "C"}]},
            "processes": {"summary": {"total": 1}},
        }
        target = db.reference("monitoring/server-info/python")
        target.set(sample)
        # The emulator REST endpoint can return 401 for rules denials.
        denied = (exceptions.UnauthenticatedError, exceptions.PermissionDeniedError)
        with self.assertRaises(denied):
            target.set(sample)
        with self.assertRaises(denied):
            db.reference("monitoring").get()
