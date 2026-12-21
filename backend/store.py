"""Index by server and UTC capture time. A late write never changes the latest row."""

import asyncio
import json
from contextlib import asynccontextmanager, nullcontext
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import URL, event, text
from sqlalchemy.ext.asyncio import create_async_engine

from monitor_fetcher import validate_sample
from . import events


def utcnow():
    return datetime.now(timezone.utc)


def iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="microseconds")


class Conflict(Exception):
    """Two different payloads claim the same capture time on the same host."""


class Store:
    def __init__(self, path: Path | None, days: int, *, url=None, intervals=None, deliver=False, live=None):
        self.postgres = bool(url)
        self.intervals = intervals or {}
        self.deliver = deliver
        self.live = live
        self.retention = timedelta(days=days)
        self.writer = nullcontext() if url else asyncio.Lock()
        if url:
            if not url.startswith(("postgresql://", "postgresql+asyncpg://")):
                raise ValueError("Expected a PostgreSQL URL")
            self.engine = create_async_engine(
                url.replace("postgresql://", "postgresql+asyncpg://", 1), pool_size=10,
                max_overflow=0, pool_timeout=5, pool_pre_ping=True, hide_parameters=True,
                connect_args={"command_timeout": 20, "timeout": 5},
            )
            return
        if path is None:
            raise ValueError("A SQLite path or PostgreSQL URL is required")
        path.parent.mkdir(parents=True, exist_ok=True)
        self.engine = create_async_engine(
            URL.create("sqlite+aiosqlite", database=str(path)), pool_size=5,
            max_overflow=0, pool_timeout=5, hide_parameters=True, connect_args={"timeout": 5},
        )

        @event.listens_for(self.engine.sync_engine, "connect")
        def configure(connection, _):
            cursor = connection.cursor()
            cursor.execute("PRAGMA busy_timeout=5000")
            cursor.close()

    @asynccontextmanager
    async def write(self):
        async with self.writer, self.engine.begin() as conn:
            yield conn

    async def start(self, *, prune=True):
        async with self.engine.begin() as conn:
            if self.postgres:
                await conn.execute(text("SELECT pg_advisory_xact_lock(764201)"))
            else:
                await conn.execute(text("PRAGMA journal_mode=WAL"))
            await conn.execute(text("""
                CREATE TABLE IF NOT EXISTS samples (
                    host TEXT NOT NULL, captured TEXT NOT NULL, received TEXT NOT NULL,
                    payload TEXT NOT NULL, PRIMARY KEY(host, captured)
                )
            """ + ("" if self.postgres else " WITHOUT ROWID")))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS expiry ON samples(captured)"))
            await events.schema(conn)
        if prune:
            await self.prune()
        # Initialize existing Phase 4 databases without replaying old alerts.
        async with self.engine.connect() as conn:
            missing = (await conn.execute(text("""
                SELECT s.host,s.payload,s.captured FROM samples s
                LEFT JOIN monitor_state m ON m.host=s.host
                WHERE m.host IS NULL AND s.captured=(
                    SELECT MAX(t.captured) FROM samples t WHERE t.host=s.host)
            """))).all()
        for host, payload, stamp in missing:
            async with self.write() as conn:
                await events.transition(conn, host, stamp, iso(utcnow()), events.rules(json.loads(payload)),
                                        postgres=self.postgres, deliver=False, seed=True)

    async def prune(self):
        cutoff = iso(utcnow() - self.retention)
        while True:
            async with self.writer, self.engine.begin() as conn:
                result = await conn.execute(text("""
                    DELETE FROM samples WHERE (host,captured) IN
                    (SELECT host,captured FROM samples WHERE captured < :cutoff LIMIT 500)
                """), {"cutoff": cutoff})
            if result.rowcount < 500:
                break
            await asyncio.sleep(0)

        async with self.write() as conn:
            await conn.execute(text("DELETE FROM monitor_state WHERE captured < :cutoff"), {"cutoff": cutoff})
            await conn.execute(text("""
                DELETE FROM notifications WHERE occurred < :cutoff AND delivery IN ('sent','local','failed')
            """), {"cutoff": cutoff})

    async def insert(self, host, sample):
        validate_sample(sample)
        now = utcnow()
        captured = datetime.fromisoformat(sample["timestamp"])
        if not now - self.retention <= captured <= now + timedelta(minutes=2):
            raise ValueError("Sample outside permitted time window")
        if not isinstance(sample["systemInfo"]["basics"].get("hostname"), str):
            raise ValueError("Missing hostname")
        basics = sample["systemInfo"]["basics"]
        top = sample["processes"]["topProcesses"]
        if not all(isinstance(group, dict) for group in (
            basics.get("os"), basics.get("hardware"), sample["cpu"]["usage"].get("loadAverages"),
            sample.get("firewall"),
        )):
            raise ValueError("Missing hardware, OS, load or firewall information")
        if not isinstance(sample["network"]["dns"].get("servers"), list):
            raise ValueError("Missing DNS server list")
        for key in ("cpu", "memory"):
            if not isinstance(top.get(key), list) or any(
                not isinstance(row, dict) or not isinstance(row.get("name"), str)
                or not isinstance(row.get("status"), str) for row in top[key]
            ):
                raise ValueError("Invalid process list")
        for volume in sample["storage"]["volumes"]:
            if not isinstance(volume, dict) or not isinstance(volume.get("size"), dict) or not isinstance(volume.get("smart"), dict):
                raise ValueError("Invalid volume")
        cpu = sample["cpu"]["usage"].get("overall")
        total = sample["memory"]["physical"].get("total")
        if type(cpu) not in (int, float) or not 0 <= cpu <= 100 or type(total) is not int or total <= 0:
            raise ValueError("Invalid CPU or memory reading")
        stamp = iso(captured)
        payload = json.dumps({**sample, "timestamp": stamp}, sort_keys=True,
                             allow_nan=False, separators=(",", ":"))
        values = {"host": host, "captured": stamp, "received": iso(now), "payload": payload}
        async with self.write() as conn:
            result = await conn.execute(text("""
                INSERT INTO samples(host,captured,received,payload)
                VALUES (:host,:captured,:received,:payload)
                ON CONFLICT(host,captured) DO NOTHING
            """), values)
            if not result.rowcount:
                previous = await conn.scalar(text("""
                    SELECT payload FROM samples WHERE host=:host AND captured=:captured
                """), values)
                if previous != payload:
                    raise Conflict()
                return False
            changes = events.rules(sample)
            changes["offline"] = (now - captured).total_seconds() > self.intervals.get(host, 30) * 3
            await events.transition(conn, host, stamp, iso(now), changes,
                                    postgres=self.postgres, deliver=self.deliver)
        if self.live:
            self.live.changed()
        return True

    async def check_offline(self):
        now = utcnow()
        states = await self.states()
        for host, interval in self.intervals.items():
            state = states.get(host)
            if not state or "offline" in state["flags"]:
                continue
            stamp = state["captured"]
            if (now - datetime.fromisoformat(stamp)).total_seconds() <= interval * 3:
                continue
            async with self.write() as conn:
                changed = await events.transition(conn, host, stamp, iso(now), {"offline": True},
                                                  postgres=self.postgres, deliver=self.deliver)
            if changed and self.live:
                self.live.changed()

    async def states(self):
        async with self.engine.connect() as conn:
            rows = await conn.execute(text("SELECT host,captured,flags,revision FROM monitor_state"))
            return {row["host"]: row for row in rows.mappings()}

    async def notifications(self, host):
        async with self.engine.connect() as conn:
            rows = await conn.execute(text("""
                SELECT id,rule,transition,occurred,delivery,attempts FROM notifications
                WHERE host=:host ORDER BY occurred DESC,id LIMIT 50
            """), {"host": host})
            return [dict(row) for row in rows.mappings()]

    async def history(self, host, limit, before=None):
        params = {"host": host, "limit": limit, "before": iso(before) if before else "Z"}
        async with self.engine.connect() as conn:
            rows = await conn.scalars(text("""
                SELECT payload FROM samples WHERE host=:host AND captured<:before
                ORDER BY captured DESC LIMIT :limit
            """), params)
            return [json.loads(row) for row in rows]

    async def series(self, host, minutes):
        """Aggregate at most 120 time buckets without transferring full snapshots."""
        end = utcnow()
        start = end - timedelta(minutes=minutes)
        params = {"host": host, "start": iso(start), "end": iso(end),
                  "origin": int(start.timestamp()), "width": (minutes * 60 + 119) // 120}
        readings = """
            SELECT captured,
                MIN(119, (strftime('%s', substr(captured, 1, 19)) - :origin) / :width) AS bucket,
                json_extract(payload, '$.cpu.usage.overall') AS cpu,
                json_extract(payload, '$.memory.physical.used') AS used,
                json_extract(payload, '$.memory.physical.total') AS total,
                json_extract(payload, '$.storage.volumes[0].size.percentage') AS disk
            FROM samples WHERE host=:host AND captured BETWEEN :start AND :end
        """
        if self.postgres:
            readings = """
                SELECT captured, LEAST(119,
                    (CAST(FLOOR(EXTRACT(EPOCH FROM CAST(captured AS timestamptz))) AS bigint)
                        - CAST(:origin AS bigint)) / CAST(:width AS bigint)) AS bucket,
                    CAST(doc #>> '{cpu,usage,overall}' AS numeric) AS cpu,
                    CASE WHEN jsonb_typeof(doc #> '{memory,physical,used}')='number'
                         THEN CAST(doc #>> '{memory,physical,used}' AS numeric) END AS used,
                    CAST(doc #>> '{memory,physical,total}' AS numeric) AS total,
                    CASE WHEN jsonb_typeof(doc #> '{storage,volumes,0,size,percentage}')='number'
                         THEN CAST(doc #>> '{storage,volumes,0,size,percentage}' AS numeric) END AS disk
                FROM (SELECT captured, CAST(payload AS jsonb) AS doc FROM samples
                      WHERE host=:host AND captured BETWEEN :start AND :end) s
            """
        async with self.engine.connect() as conn:
            rows = await conn.execute(text("WITH readings AS (" + readings + ") " + """
                SELECT MIN(captured) AS first, MAX(captured) AS timestamp, COUNT(*) AS count,
                       ROUND(AVG(cpu), 2) AS cpu,
                       ROUND(AVG(CASE WHEN used BETWEEN 0 AND total THEN 100.0 * used / total END), 2) AS memory,
                       ROUND(AVG(CASE WHEN disk BETWEEN 0 AND 100 THEN disk END), 2) AS disk
                FROM readings GROUP BY bucket ORDER BY bucket
            """), params)
            return [dict(row) for row in rows.mappings()]

    async def last_times(self, ids):
        states = await self.states()
        return {host: states[host]["captured"] if host in states else None for host in ids}

    async def close(self):
        await self.engine.dispose()
