from flask import Flask, jsonify, request
from agent_auth import agent_token
import hmac
import os
import platform
import psutil
import datetime
import socket
import time
import subprocess
import re
import json

app = Flask(__name__)


def get_system_info():
    # Flask can dispatch requests on threads without a COM apartment.
    import pythoncom
    pythoncom.CoInitialize()
    try:
        return _read_system_info()
    finally:
        pythoncom.CoUninitialize()


def _windows_inventory(client):
    """Optional queries must not prevent basic host readings on restricted machines."""
    result = {}
    try:
        rows = client.query("SELECT Name, DisplayName, ProcessId FROM Win32_Service WHERE State='Running'")
        services = [{"name": row.Name, "displayName": row.DisplayName, "pid": row.ProcessId}
                    for row in rows if row.Name]
        result["services"] = {"total": len(services), "running": services}
    except Exception:
        app.logger.warning("Running services unavailable")
    try:
        adapters = client.query("SELECT DNSServerSearchOrder FROM Win32_NetworkAdapterConfiguration WHERE IPEnabled=True")
        servers = dict.fromkeys(address for adapter in adapters
                                for address in (adapter.DNSServerSearchOrder or []) if address)
        result["dns"] = {"servers": list(servers), "source": "windows"}
    except Exception:
        app.logger.warning("DNS configuration unavailable")
    return result


def _read_system_info():
    import wmi
    c = wmi.WMI()
    os_info = c.Win32_OperatingSystem()[0]
    bios_info = c.Win32_BIOS()[0]
    computer_system = c.Win32_ComputerSystem()[0]
    boot_time = datetime.datetime.fromtimestamp(psutil.boot_time())
    uptime = datetime.datetime.now() - boot_time
    return {
        **_windows_inventory(c),
        "systemInfo": {
            "basics": {
                "hostname": socket.gethostname(),
                "os": {
                    "name": os_info.Caption,
                    "version": os_info.Version,
                    "kernel": platform.release(),
                    "architecture": platform.machine(),
                    "lastBoot": boot_time.isoformat(),
                    "uptime": str(uptime).split('.')[0]
                },
                "hardware": {
                    "manufacturer": computer_system.Manufacturer,
                    "model": computer_system.Model,
                    "serialNumber": (bios_info.SerialNumber or "").strip(),
                    "biosVersion": bios_info.SMBIOSBIOSVersion
                }
            }
        }
    }

def get_cpu_info():
    freq = psutil.cpu_freq()
    # Prime both non-blocking counters before the same one-second sample window.
    psutil.cpu_times_percent()
    psutil.cpu_percent(percpu=True)
    overall = psutil.cpu_percent(interval=1)
    usage = psutil.cpu_times_percent()
    logical_usage = psutil.cpu_percent(percpu=True)
    return {
        "cpu": {
            "hardware": {
                "processors": 1,
                "cores": psutil.cpu_count(logical=False),
                "threads": psutil.cpu_count(logical=True),
                "modelName": platform.processor(),
                "baseSpeed": round(freq.min, 2) if freq else None,
                "maxSpeed": round(freq.max, 2) if freq else None
            },
            "usage": {
                "overall": overall,
                "user": usage.user,
                "system": usage.system,
                "idle": usage.idle,
                "iowait": getattr(usage, 'iowait', 0),
                "loadAverages": {},
                "sampleSeconds": 1
            },
            "temperature": {
                "current": None,
                "min": None,
                "max": None,
                "critical": None
            },
            "perCore": [
                {"id": i, "usage": u, "temperature": None, "frequency": freq.current if freq else None}
                for i, u in enumerate(logical_usage)
            ]
        }
    }

def get_memory_info():
    vm = psutil.virtual_memory()
    sm = psutil.swap_memory()
    return {
        "memory": {
            "physical": {
                "total": vm.total // (1024 * 1024),
                "used": vm.used // (1024 * 1024),
                "free": vm.free // (1024 * 1024),
                "available": vm.available // (1024 * 1024),
                "buffers": 0,
                "cached": 0,
                "sharedMemory": 0,
                "swapCached": 0
            },
            "swap": {
                "total": sm.total // (1024 * 1024),
                "used": sm.used // (1024 * 1024),
                "free": sm.free // (1024 * 1024),
                "swappiness": 0
            },
            "virtualMemory": {
                "total": (vm.total + sm.total) // (1024 * 1024),
                "used": (vm.used + sm.used) // (1024 * 1024),
                "free": (vm.available + sm.free) // (1024 * 1024)
            }
        }
    }

def get_disk_info():
    partitions = psutil.disk_partitions()
    volumes = []
    for p in partitions:
        try:
            usage = psutil.disk_usage(p.mountpoint)
            volumes.append({
                "device": p.device,
                "mountPoint": p.mountpoint,
                "fileSystem": p.fstype,
                "size": {
                    "total": usage.total // (1024 * 1024),
                    "used": usage.used // (1024 * 1024),
                    "free": usage.free // (1024 * 1024),
                    "percentage": usage.percent
                },
                "performance": {
                    "iops": {"read": None, "write": None},
                    "throughput": {"read": None, "write": None},
                    "latency": {"read": None, "write": None}
                },
                "smart": {
                    "status": "unknown",
                    "temperature": None,
                    "powerOnHours": None,
                    "reallocatedSectors": None,
                    "pendingSectors": None
                }
            })
        except Exception:
            continue
    return {"storage": {"volumes": volumes, "raidArrays": []}}

def get_network_info(dns=None):
    connections = psutil.net_connections()
    return {
        "network": {
            "interfaces": [],
            "connections": {
                "total": len(connections),
                "established": len([c for c in connections if c.status == 'ESTABLISHED']),
                "listening": len([c for c in connections if c.status == 'LISTEN']),
                "timeWait": len([c for c in connections if c.status == 'TIME_WAIT']),
                "closeWait": len([c for c in connections if c.status == 'CLOSE_WAIT'])
            },
            "dns": dns or {"servers": [], "source": "unavailable"}
        }
    }

def get_process_info():
    fields = ["pid", "name", "username", "memory_percent", "status", "num_threads", "create_time"]
    rows = []
    counters = []
    for process in psutil.process_iter(fields):
        row = dict(process.info)
        row["status"] = row.get("status") or "unknown"
        rows.append(row)
        if not row.get("pid") or not row.get("name"):
            continue  # PID 0 is the Windows idle process.
        try:
            # Independent counters keep concurrent requests from resetting one another.
            counter = psutil.Process(row["pid"])
            if row.get("create_time") != counter.create_time():
                continue
            counter.cpu_percent()
            counters.append((counter, row))
        except psutil.Error:
            continue
    if counters:
        time.sleep(0.2)
    for counter, row in counters:
        try:
            if counter.is_running():
                row["cpu_percent"] = counter.cpu_percent()
        except psutil.Error:
            continue

    def top_process(metric):
        candidates = (row for row in rows if row.get(metric) is not None and row.get("name")
                      and row.get("pid") != 0)
        return sorted(candidates, key=lambda info: info[metric], reverse=True)[:5]

    return {
        "processes": {
            "summary": {
                "total": len(rows),
                **{state: sum(row["status"] == state for row in rows)
                   for state in ("running", "sleeping", "stopped", "zombie")}
            },
            "topProcesses": {
                "cpu": top_process("cpu_percent"),
                "memory": top_process("memory_percent")
            }
        }
    }

def get_firewall_status():
    try:
        output = subprocess.check_output(['netsh', 'advfirewall', 'show', 'allprofiles'], text=True, timeout=15)
        status = {"domain": None, "private": None, "public": None}
        lines = output.splitlines()
        current = None
        for line in lines:
            line = line.strip()
            if "Domain Profile Settings" in line:
                current = "domain"
            elif "Private Profile Settings" in line:
                current = "private"
            elif "Public Profile Settings" in line:
                current = "public"
            elif line.startswith("State") and current:
                state_value = line.split()[-1]
                status[current] = state_value
        return {"firewall": status}
    except Exception as e:
        return {"firewall": {"error": str(e)}}

def parse_backup_jobs(output):
    """Parse English schtasks LIST output, including CRLF and times with colons."""
    jobs = []
    for block in re.split(r"\n[ \t]*\n", output.replace("\r\n", "\n")):
        fields = {}
        for line in block.splitlines():
            key, sep, value = line.partition(":")
            if sep:
                fields[key.strip()] = value.strip()
        name = fields.get("TaskName")
        if name and "backup" in name.casefold():
            jobs.append({
                "taskName": name,
                "lastRun": fields.get("Last Run Time", "Unknown"),
                "nextRun": fields.get("Next Run Time", "Unknown"),
                "status": fields.get("Last Result", "Unknown"),
            })
    return jobs


def get_backup_jobs():
    try:
        output = subprocess.check_output(
            ["schtasks", "/query", "/fo", "LIST", "/v"], text=True, timeout=15
        )
        return {"backups": parse_backup_jobs(output)}
    except (OSError, subprocess.SubprocessError, UnicodeError) as exc:
        return {"backups": {"error": str(exc)}}


def get_smart_info():
    try:
        command = [
            "powershell", "-Command",
            "Get-PhysicalDisk | Select-Object DeviceId, FriendlyName, HealthStatus, OperationalStatus, MediaType, Size | ConvertTo-Json"
        ]
        output = subprocess.check_output(command, text=True, timeout=15)
        disks = json.loads(output)
        if isinstance(disks, dict): disks = [disks]
        return {"smart": {"disks": disks}}
    except Exception as e:
        return {"smart": {"error": str(e)}}

def get_mysql_metrics():
    login_path = os.environ.get("MONITOR_MYSQL_LOGIN_PATH")
    if not login_path:
        return {"mysql": {"error": "MySQL monitoring is not configured"}}
    try:
        result = subprocess.check_output([
            "mysql", f"--login-path={login_path}", "-e", "SHOW GLOBAL STATUS"
        ], text=True, timeout=15)
        lines = result.strip().splitlines()
        metrics = {}
        for line in lines[1:]:
            parts = line.split()
            if len(parts) == 2:
                key, val = parts
                if key in ["Threads_connected", "Queries", "Connections", "Slow_queries"]:
                    try:
                        metrics[key] = int(val)
                    except ValueError:
                        metrics[key] = val
        return {"mysql": metrics}
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return {"mysql": {"error": "MySQL status query failed"}}

@app.route('/api/server-info')
def server_info():
    try:
        expected = agent_token()
    except ValueError:
        return jsonify(error="Agent authentication is not configured"), 503
    supplied = request.headers.get("Authorization", "")
    if not hmac.compare_digest(supplied.encode(), f"Bearer {expected}".encode()):
        return jsonify(error="Unauthorized"), 401, {"WWW-Authenticate": "Bearer"}
    data = {
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    }
    data.update(get_system_info())
    data.update(get_cpu_info())
    data.update(get_memory_info())
    data.update(get_disk_info())
    data.update(get_network_info(data.pop("dns", None)))
    data.update(get_process_info())
    data.update(get_firewall_status())
    data.update(get_backup_jobs())
    data.update(get_smart_info())
    data.update(get_mysql_metrics())
    return jsonify(data)

if __name__ == '__main__':
    agent_token()
    app.run(host="127.0.0.1", port=5000)
