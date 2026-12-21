"""Persist changes and notification jobs in the same transaction as the reading."""

import asyncio
import json
import logging
import time
from uuid import uuid4

import httpx
from sqlalchemy import text

from monitor_fetcher import check_url

log = logging.getLogger(__name__)


async def schema(conn):
    for ddl in (
        """CREATE TABLE IF NOT EXISTS monitor_state (
            host TEXT PRIMARY KEY, captured TEXT NOT NULL, flags TEXT NOT NULL,
            revision TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS notifications (
            id TEXT PRIMARY KEY, host TEXT NOT NULL, rule TEXT NOT NULL,
            transition TEXT NOT NULL, occurred TEXT NOT NULL,
            delivery TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
            due DOUBLE PRECISION NOT NULL, lease TEXT)""",
        "CREATE INDEX IF NOT EXISTS notify_due ON notifications(delivery,due)",
        "CREATE INDEX IF NOT EXISTS notify_host ON notifications(host,occurred)",
    ):
        await conn.execute(text(ddl))


def rules(sample):
    available = sample["memory"]["physical"].get("available")
    disk = [v["size"].get("percentage") for v in sample["storage"]["volumes"]]
    measurements = [n for n in disk if type(n) in (int, float) and 0 <= n <= 100]
    return {
        "cpu": sample["cpu"]["usage"]["overall"] > 90,
        "memory": available < 2000 if type(available) in (int, float) else None,
        "disk": max(measurements) > 90 if measurements else None,
    }


async def transition(conn, host, captured, now, changes, *, postgres, deliver, seed=False):
    """Serialize transitions per host. Late rows invalidate charts without reopening incidents."""
    params = {"host": host, "stamp": captured, "revision": uuid4().hex}
    await conn.execute(text("""
        INSERT INTO monitor_state(host,captured,flags,revision) VALUES (:host,'','[]',:revision)
        ON CONFLICT(host) DO NOTHING
    """), params)
    row = (await conn.execute(text(
        "SELECT captured,flags FROM monitor_state WHERE host=:host" +
        (" FOR UPDATE" if postgres else "")
    ), params)).one()
    offline_check = set(changes) == {"offline"}
    if offline_check and row.captured != captured:
        return False
    if not offline_check and row.captured >= captured:
        await conn.execute(text("UPDATE monitor_state SET revision=:revision WHERE host=:host"), params)
        return False
    flags = set(json.loads(row.flags))
    changed = False
    for rule, active in changes.items():
        if active is None or (rule in flags) == active:
            continue
        changed = True
        if active:
            flags.add(rule)
        else:
            flags.remove(rule)
        if not seed:
            await conn.execute(text("""
                INSERT INTO notifications(id,host,rule,transition,occurred,delivery,due)
                VALUES (:id,:host,:rule,:state,:now,:delivery,:due)
            """), {"id": uuid4().hex, "host": host, "rule": rule,
                   "state": "opened" if active else "resolved", "now": now,
                   "delivery": "pending" if deliver else "local", "due": time.time()})
    await conn.execute(text("""
        UPDATE monitor_state SET captured=:stamp,flags=:flags,revision=:revision WHERE host=:host
    """), {**params, "flags": json.dumps(sorted(flags))})
    return changed


class Notifier:
    """Database-backed queue. Expired leases make interrupted deliveries retryable."""
    def __init__(self, store, client, url, token=None):
        if url:
            check_url(url)
        self.store = store
        self.client = client
        self.url = url
        self.token = token

    async def claim(self):
        lock = " FOR UPDATE SKIP LOCKED" if self.store.postgres else ""
        now = time.time()
        async with self.store.write() as conn:
            result = await conn.execute(text(f"""
                UPDATE notifications SET delivery='sending', attempts=attempts+1,
                    due=:expires, lease=:lease
                WHERE id=(SELECT id FROM notifications
                    WHERE delivery IN ('pending','sending') AND due<=:now
                    ORDER BY due,id LIMIT 1{lock})
                RETURNING id,host,rule,transition,occurred,attempts,lease
            """), {"now": now, "expires": now + 45, "lease": uuid4().hex})
            return result.mappings().first()

    async def once(self):
        if not self.url:
            return False
        job = await self.claim()
        if not job:
            return False
        headers = {"Idempotency-Key": job["id"]}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        payload = {k: job[k] for k in ("id", "host", "rule", "transition", "occurred")}
        status = "sent"
        try:
            async with asyncio.timeout(10), self.client.stream(
                "POST", self.url, headers=headers, json=payload, follow_redirects=False
            ) as response:
                response.raise_for_status()
        except (httpx.HTTPError, TimeoutError):
            status = "failed" if job["attempts"] >= 5 else "pending"
            log.warning("Notification %s, attempt %d", status, job["attempts"])
        async with self.store.write() as conn:
            await conn.execute(text("""
                UPDATE notifications SET delivery=:status, lease=NULL, due=:due
                WHERE id=:id AND lease=:lease
            """), {"id": job["id"], "lease": job["lease"], "status": status,
                   "due": time.time() + 2 ** min(job["attempts"], 6)})
        return True

    async def run(self):
        while True:
            try:
                if await self.once():
                    continue
            except Exception as exc:
                log.warning("Notification queue unavailable (%s)", type(exc).__name__)
            await asyncio.sleep(1)

