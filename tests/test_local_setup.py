import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.config import Registry, runtime_settings
from backend.setup_local import initialize


class LocalSetupTests(unittest.TestCase):
    def test_local_setup_is_private_push_only_and_non_overwriting(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            initialize(root, "demo-project")
            runtime = root / "runtime.env"
            if os.name != "nt":
                self.assertEqual(runtime.stat().st_mode & 0o077, 0)
            before = runtime.read_bytes()
            with self.assertRaises(FileExistsError):
                initialize(root, "different")
            self.assertEqual(before, runtime.read_bytes())
            with patch("backend.config.__file__", str(root / "backend" / "config.py")), patch.dict(
                os.environ, {"MONITOR_HOSTS": str(root / "hosts.json")}, clear=True
            ):
                settings = runtime_settings()
                registry = Registry.load(settings)
                self.assertEqual(settings["FIREBASE_PROJECT_ID"], "demo-project")
                self.assertIsNone(registry.hosts[0].url)
                self.assertIn("local-01", registry.credentials(settings))
                self.assertNotIn("MONITOR_AGENT_TOKEN", os.environ)
                os.environ["MONITOR_AGENT_TOKEN"] = "invalid"
                with self.assertRaisesRegex(ValueError, "MONITOR_AGENT_TOKEN"):
                    registry.credentials(runtime_settings())

    def test_explicit_missing_registry_does_not_fall_back(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(FileNotFoundError, "Check MONITOR_HOSTS"):
                Registry.load({"MONITOR_HOSTS": str(Path(tmp) / "missing.json")})

