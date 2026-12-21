"""Create a push-only registry and a private token for local development."""

import argparse
import json
import os
import secrets
from pathlib import Path


def initialize(root: Path, project: str = ""):
    registry = root / "hosts.json"
    runtime = root / "runtime.env"
    if registry.exists() or runtime.exists():
        raise FileExistsError("hosts.json or runtime.env already exists. No files were changed.")
    if any(c.isspace() for c in project):
        raise ValueError("Provide a single Firebase project ID")
    settings = {"hosts": [{"id": "local-01", "token_env": "MONITOR_AGENT_TOKEN", "interval": 30}]}
    token = secrets.token_urlsafe(48)
    content = f"MONITOR_AGENT_TOKEN={token}\n"
    if project:
        content += f"FIREBASE_PROJECT_ID={project}\n"
    with os.fdopen(os.open(runtime, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
        out.write(content)
    with registry.open("x", encoding="utf-8") as out:
        json.dump(settings, out, indent=2)
        out.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-id", default=os.getenv("FIREBASE_PROJECT_ID", ""))
    args = parser.parse_args()
    try:
        initialize(Path.cwd(), args.project_id)
    except (FileExistsError, ValueError) as exc:
        parser.error(str(exc))
    print("Created hosts.json and runtime.env. local-01 is waiting for incoming samples.")
    if not args.project_id:
        print("Set FIREBASE_PROJECT_ID for authenticated dashboard reads.")

