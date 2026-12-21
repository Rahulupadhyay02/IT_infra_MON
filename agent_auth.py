"""Shared machine credential configuration for the agent and its poller."""

import os


def agent_token(name="MONITOR_AGENT_TOKEN", *, environ=None):
    token = (os.environ if environ is None else environ).get(name, "")
    if len(token) < 32 or not token.isascii() or not token.isprintable() or " " in token:
        raise ValueError(f"Set {name} to a random token of at least 32 ASCII characters")
    return token
