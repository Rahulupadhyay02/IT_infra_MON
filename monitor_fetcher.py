"""Poll one Windows agent and publish its snapshots to Firebase."""

import os
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit

from agent_auth import agent_token

import firebase_admin
import requests
from firebase_admin import db


def check_url(url):
    target = urlsplit(url)
    local = target.hostname in ("127.0.0.1", "localhost", "::1")
    if not target.hostname or target.username is not None or not (
        target.scheme == "https" or (target.scheme == "http" and local)
    ):
        raise ValueError("MONITOR_URL requires HTTPS or local loopback HTTP")


def publish_sample(url):
    check_url(url)
    response = requests.get(
        url, timeout=60, allow_redirects=False,
        headers={"Authorization": f"Bearer {agent_token()}"},
    )
    response.raise_for_status()
    if response.is_redirect:
        raise ValueError("Use the final agent URL without redirects")
    data = response.json()
    validate_sample(data)
    key = datetime.now(timezone.utc).isoformat().replace(":", "-").replace(".", "-")
    db.reference(f"/monitoring/server-info/{key}").set(data)


def validate_sample(data):
    # Catch error envelopes and missing metric groups before a write.
    required = {
        "systemInfo": ("basics",),
        "cpu": ("usage", "hardware"),
        "memory": ("physical", "swap", "virtualMemory"),
        "network": ("connections", "dns"),
        "processes": ("summary", "topProcesses"),
    }
    if not isinstance(data, dict):
        raise ValueError("Expected a monitoring object")
    for group, keys in required.items():
        section = data.get(group)
        if not isinstance(section, dict) or not all(
            isinstance(section.get(key), dict) and section[key] for key in keys
        ):
            raise ValueError(f"Incomplete monitoring group: {group}")
    storage = data.get("storage")
    if not isinstance(storage, dict) or not isinstance(storage.get("volumes"), list):
        raise ValueError("Expected a list of storage volumes")
    timestamp = data.get("timestamp")
    if not isinstance(timestamp, str) or datetime.fromisoformat(timestamp).tzinfo is None:
        raise ValueError("Expected a timestamp with a time zone")


def initialize_database(database_url):
    # Use the same restricted identity for all database calls from this app.
    return firebase_admin.initialize_app(options={
        "databaseURL": database_url,
        "databaseAuthVariableOverride": {
            "uid": "monitor-fetcher", "token": {"role": "ingestion"},
        },
    })


def main():
    url = os.environ["MONITOR_URL"]
    check_url(url)
    agent_token()
    initialize_database(os.environ["FIREBASE_DATABASE_URL"])
    while True:
        try:
            publish_sample(url)
            print("Published monitoring snapshot.")
        except Exception as exc:
            print(f"Snapshot failed ({type(exc).__name__}). Retrying in 30 seconds.")
        time.sleep(30)


if __name__ == "__main__":
    main()
