"""Only a trusted, local registry controls outbound polling destinations."""

import os
from collections import ChainMap
from pathlib import Path
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from starlette.config import Config

from agent_auth import agent_token
from monitor_fetcher import check_url


def runtime_settings():
    """Load only backend settings, without mutating the process environment."""
    path = Path(__file__).resolve().parent.parent / "runtime.env"
    values = Config(path).file_values if path.is_file() else {}
    return ChainMap(os.environ, values)


class Host(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,62}$")
    token_env: str = Field(pattern=r"^[A-Z][A-Z0-9_]*$")
    url: str | None = None  # No URL means the host pushes to the API.
    interval: int = Field(default=30, ge=5, le=3600)

    @model_validator(mode="after")
    def validate_url(self) -> Self:
        if self.url is not None:
            check_url(self.url)
        return self


class Registry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hosts: list[Host] = Field(min_length=1, max_length=1000)
    concurrency: int = Field(default=8, ge=1, le=64)
    retention_days: int = Field(default=7, ge=1, le=365)

    @model_validator(mode="after")
    def unique_hosts(self) -> Self:
        if len({h.id for h in self.hosts}) != len(self.hosts):
            raise ValueError("Each server requires a unique ID")
        return self

    def credentials(self, environ=None):
        tokens = {h.id: SecretStr(agent_token(h.token_env, environ=environ)) for h in self.hosts}
        if len(set(tokens.values())) != len(tokens):
            raise ValueError("Use a different token for each server")
        return tokens

    @classmethod
    def load(cls, environ=None):
        settings = runtime_settings() if environ is None else environ
        path = Path(settings.get("MONITOR_HOSTS", "hosts.json"))
        try:
            return cls.model_validate_json(path.read_bytes())
        except FileNotFoundError:
            hint = ("Check MONITOR_HOSTS." if "MONITOR_HOSTS" in settings else
                    "Run python -m backend.setup_local from the project root, or set MONITOR_HOSTS.")
            raise FileNotFoundError(f"Missing host registry at {path.resolve()}. {hint}") from None
