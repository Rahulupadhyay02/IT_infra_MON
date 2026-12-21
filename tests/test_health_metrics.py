import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import agent


class HealthMetricsTests(unittest.TestCase):
    @patch("agent.subprocess.check_output")
    @patch("agent.psutil.disk_usage")
    @patch("agent.psutil.disk_partitions")
    def test_windows_physical_bytes_and_volume_mib(self, partitions, disk_usage, command):
        command.return_value = '{"DeviceId":"0","Size":1024209543168}'
        partitions.return_value = [SimpleNamespace(device="C:", mountpoint="C:", fstype="NTFS")]
        disk_usage.return_value = SimpleNamespace(total=948400 << 20, used=764210 << 20,
                                                  free=184190 << 20, percent=80.6)
        self.assertEqual(agent.get_smart_info()["smart"]["disks"][0]["Size"], 1024209543168)
        self.assertEqual(agent.get_disk_info()["storage"]["volumes"][0]["size"],
                         {"total": 948400, "used": 764210, "free": 184190, "percentage": 80.6})

    @patch("agent.psutil.swap_memory")
    @patch("agent.psutil.virtual_memory")
    def test_memory_units_and_no_swap(self, vm, swap):
        vm.return_value = SimpleNamespace(total=16 << 30, used=10 << 30, free=2 << 30, available=6 << 30)
        swap.return_value = SimpleNamespace(total=0, used=0, free=0)
        memory = agent.get_memory_info()["memory"]
        self.assertEqual(memory["physical"]["total"], 16384)
        self.assertEqual(memory["physical"]["free"], 2048)
        self.assertEqual(memory["physical"]["available"], 6144)
        self.assertEqual(memory["virtualMemory"], {"total": 16384, "used": 10240, "free": 6144})
        self.assertEqual(memory["swap"]["total"], 0)

    def test_only_running_services_and_configured_resolvers(self):
        client = Mock()
        client.query.side_effect = [
            [SimpleNamespace(Name="Spooler", DisplayName="Print Spooler", ProcessId=438)],
            [SimpleNamespace(DNSServerSearchOrder=addresses) for addresses in
             (["10.0.0.1"], None, ["10.0.0.1", "10.0.0.2"])],
        ]
        inventory = agent._windows_inventory(client)
        self.assertIn("State='Running'", client.query.call_args_list[0].args[0])
        self.assertEqual(inventory["services"]["running"][0]["pid"], 438)
        self.assertEqual(inventory["dns"], {"source": "windows", "servers": ["10.0.0.1", "10.0.0.2"]})
        client.query.side_effect = PermissionError()
        with self.assertLogs(agent.app.logger, level="WARNING"):
            self.assertEqual(agent._windows_inventory(client), {})

    @patch("agent.psutil.cpu_freq", return_value=None)
    @patch("agent.psutil.cpu_times_percent")
    @patch("agent.psutil.cpu_percent")
    def test_cpu_reads_after_priming(self, load, times, freq):
        load.side_effect = [[0, 0], 30, [10, 50]]
        times.side_effect = [None, SimpleNamespace(user=12, system=18, idle=70)]
        cpu = agent.get_cpu_info()["cpu"]
        self.assertEqual(cpu["usage"]["overall"], 30)
        self.assertEqual(cpu["usage"]["user"], 12)
        self.assertEqual([item["usage"] for item in cpu["perCore"]], [10, 50])
        self.assertEqual(cpu["usage"]["loadAverages"], {})

    @patch("agent.time.sleep")
    @patch("agent.psutil.Process")
    @patch("agent.psutil.process_iter")
    def test_process_counters_are_sampled_together(self, processes, process, sleep):
        processes.return_value = [
            SimpleNamespace(info=dict(pid=i, status=status, name=f"worker{i}", create_time=i, memory_percent=i))
            for i, status in enumerate(["running", "stopped", "zombie", None, "sleeping", "running", "running"])
        ]
        def counter(pid):
            result = Mock()
            result.create_time.return_value = pid
            result.cpu_percent.side_effect = [0, pid * 20]
            return result
        process.side_effect = counter
        metrics = agent.get_process_info()["processes"]
        sleep.assert_called_once()
        self.assertEqual(metrics["summary"], {"total": 7, "stopped": 1, "zombie": 1,
                                              "sleeping": 1, "running": 3})
        self.assertEqual([row["cpu_percent"] for row in metrics["topProcesses"]["cpu"]],
                         [120, 100, 80, 60, 40])
        self.assertEqual(metrics["topProcesses"]["memory"][0]["pid"], 6)
        self.assertEqual(metrics["topProcesses"]["cpu"][3]["status"], "unknown")

