import os
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import requests

import agent
import monitor_fetcher


class AgentTests(unittest.TestCase):
    @patch("agent.get_system_info")
    def test_missing_or_invalid_auth_stops_before_probes(self, probe):
        client = agent.app.test_client()
        with patch.dict(os.environ, {"MONITOR_AGENT_TOKEN": ""}):
            self.assertEqual(client.get("/api/server-info").status_code, 503)
        with patch.dict(os.environ, {"MONITOR_AGENT_TOKEN": "x" * 40}):
            for headers in ({}, {"Authorization": "Bearer wrong"}):
                self.assertEqual(client.get("/api/server-info", headers=headers).status_code, 401)
        probe.assert_not_called()

    def test_remote_http_is_rejected(self):
        monitor_fetcher.check_url("http://127.0.0.1:5000/api/server-info")
        with self.assertRaises(ValueError):
            monitor_fetcher.check_url("http://agent.invalid/api/server-info")

    @patch("agent.subprocess.check_output")
    def test_mysql_is_opt_in(self, command):
        with patch.dict(os.environ, {"MONITOR_MYSQL_LOGIN_PATH": ""}):
            self.assertIn("error", agent.get_mysql_metrics()["mysql"])
        command.assert_not_called()

    def test_backup_jobs(self):
        output = (
            "TaskName: Nightly Backup\nLast Run Time: 12:34:56\nLast Result: 0\n"
            "  \nTaskName: Other\nLast Result: 1\n\nTaskName: backup 2\n"
        )
        for newline in ("\n", "\r\n"):
            with self.subTest(newline=newline):
                jobs = agent.parse_backup_jobs(output.replace("\n", newline))
                self.assertEqual([j["taskName"] for j in jobs], ["Nightly Backup", "backup 2"])
                self.assertEqual(jobs[0]["lastRun"], "12:34:56")
                self.assertEqual(jobs[0]["status"], "0")
                self.assertEqual(jobs[1]["nextRun"], "Unknown")

    def test_empty_backup_list(self):
        self.assertEqual(agent.parse_backup_jobs(""), [])

    @patch("agent.subprocess.check_output", side_effect=subprocess.TimeoutExpired("schtasks", 15))
    def test_timeout_is_reported(self, command):
        self.assertIn("error", agent.get_backup_jobs()["backups"])
        self.assertEqual(command.call_args.kwargs["timeout"], 15)

    @patch("agent.psutil.net_connections")
    def test_connection_counts_share_a_snapshot(self, connections):
        connections.return_value = [SimpleNamespace(status=s) for s in ("LISTEN", "ESTABLISHED")]
        counts = agent.get_network_info()["network"]["connections"]
        connections.assert_called_once_with()
        self.assertEqual((counts["total"], counts["listening"], counts["established"]), (2, 1, 1))

    @patch("agent.psutil.process_iter")
    def test_unreadable_process_cannot_break_sorting(self, processes):
        processes.return_value = [
            SimpleNamespace(info={"name": "restricted", "status": None,
                                  "cpu_percent": None, "memory_percent": None}),
            SimpleNamespace(info={"name": "worker", "status": "running",
                                  "cpu_percent": 0, "memory_percent": 1}),
        ]
        result = agent.get_process_info()["processes"]
        self.assertEqual(result["summary"]["total"], 2)
        self.assertEqual(result["topProcesses"]["cpu"][0]["name"], "worker")

    @unittest.skipUnless(sys.platform == "win32", "requires Windows WMI")
    def test_windows_system_info(self):
        self.assertTrue(agent.get_system_info()["systemInfo"]["basics"]["hostname"])


@patch("monitor_fetcher.db.reference")
@patch("monitor_fetcher.requests.get")
class FetcherTests(unittest.TestCase):
    url = "https://agent.invalid/api/server-info"

    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"MONITOR_AGENT_TOKEN": "x" * 40}))
        self.get_header = {"Authorization": "Bearer " + "x" * 40}

    def test_failed_request_does_not_write(self, get, reference):
        get.return_value.raise_for_status.side_effect = requests.HTTPError()
        with self.assertRaises(requests.HTTPError):
            monitor_fetcher.publish_sample(self.url)
        get.return_value.json.assert_not_called()
        reference.assert_not_called()

    def test_incomplete_sample_does_not_write(self, get, reference):
        get.return_value.is_redirect = False
        for value in (None, {"error": "unavailable"}, {"cpu": {}}):
            get.return_value.json.return_value = value
            with self.assertRaises(ValueError):
                monitor_fetcher.publish_sample(self.url)
        reference.assert_not_called()

    def test_agent_to_fetcher_contract(self, get, reference):
        # Exercise Flask serialization and the real fetcher without any host probes.
        collectors = {
            "get_system_info": {"systemInfo": {"basics": {"hostname": "test-host"}}},
            "get_cpu_info": {"cpu": {"usage": {"overall": 0}, "hardware": {"cores": 2}}},
            "get_memory_info": {"memory": {"physical": {"total": 2048},
                                           "swap": {"total": 0}, "virtualMemory": {"total": 2048}}},
            "get_disk_info": {"storage": {"volumes": []}},
            "get_network_info": {"network": {"connections": {"total": 0},
                                             "dns": {"responseTime": 20}}},
            "get_process_info": {"processes": {"summary": {"total": 1},
                                               "topProcesses": {"cpu": [], "memory": []}}},
            "get_firewall_status": {}, "get_backup_jobs": {},
            "get_mysql_metrics": {}, "get_smart_info": {},
        }
        for collector, result in collectors.items():
            self.enterContext(patch.object(agent, collector, return_value=result))
        response = agent.app.test_client().get("/api/server-info", headers=self.get_header)
        get.return_value.is_redirect = False
        self.assertEqual(response.status_code, 200)
        get.return_value.json.return_value = response.json
        monitor_fetcher.publish_sample(self.url)
        get.assert_called_once_with(self.url, timeout=60, headers=self.get_header, allow_redirects=False)
        reference.assert_called_once()
        self.assertRegex(reference.call_args.args[0], r"^/monitoring/server-info/[^./]+$")
        reference.return_value.set.assert_called_once_with(response.json)

        # Bad samples must leave the good write untouched.
        for change in ({"timestamp": "invalid"}, {"timestamp": "2026-01-01T12:00:00"},
                       {"storage": {}}, {"cpu": {"error": "unavailable"}}):
            get.return_value.json.return_value = {**response.json, **change}
            with self.assertRaises(ValueError):
                monitor_fetcher.publish_sample(self.url)
        reference.assert_called_once()
