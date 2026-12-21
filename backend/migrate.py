"""Verified, offline SQLite to PostgreSQL copy. Source is opened read-only."""

import argparse
import asyncio
import os
import sqlite3
from pathlib import Path

from sqlalchemy import text

from .store import Store


async def migrate(source, url):
    if not url:
        raise ValueError("Set MONITOR_DATABASE_URL to a dedicated PostgreSQL database")
    store = Store(None, 7, url=url)
    db = sqlite3.connect(Path(source).resolve().as_uri() + "?mode=ro", uri=True)
    counts = {}
    try:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "samples" not in tables:
            raise ValueError("Source does not contain monitoring samples")
        if "notifications" in tables and db.execute(
            "SELECT 1 FROM notifications WHERE delivery IN ('sending','pending') LIMIT 1"
        ).fetchone():
            raise ValueError("Drain notification workers before migration")
        async with store.engine.connect() as conn:
            # Refuse even a partial previous installation before any schema or state changes.
            for table in ("samples", "monitor_state", "notifications"):
                if await conn.scalar(text("SELECT to_regclass(:name) IS NOT NULL"), {"name": table}):
                    if await conn.scalar(text(f"SELECT COUNT(*) FROM {table}")):
                        raise ValueError("Destination must be empty")
        await store.start(prune=False)
        async with store.engine.begin() as conn:
            await conn.execute(text("LOCK TABLE samples,monitor_state,notifications IN EXCLUSIVE MODE"))
            for table in ("samples", "monitor_state", "notifications"):
                if await conn.scalar(text(f"SELECT COUNT(*) FROM {table}")):
                    raise ValueError("Destination must be empty")
            for table, fields in (
                ("samples", "host,captured,received,payload"),
                ("monitor_state", "host,captured,flags,revision"),
                ("notifications", "id,host,rule,transition,occurred,delivery,attempts,due,lease"),
            ):
                if table not in tables:
                    continue
                rows = db.execute(f"SELECT {fields} FROM {table}")
                names = ",".join(":" + key for key in fields.split(","))
                insert = text(f"INSERT INTO {table}({fields}) VALUES ({names})")
                count = 0
                while batch := rows.fetchmany(100):
                    await conn.execute(insert, [dict(r) for r in batch])
                    count += len(batch)
                if count != await conn.scalar(text(f"SELECT COUNT(*) FROM {table}")):
                    raise RuntimeError("Row count mismatch")
                counts[table] = count
        # Phase 4 sources have no state table. Bootstrap without delivering historic alerts.
        await store.start(prune=False)
        return counts
    finally:
        db.close()
        await store.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--apply", action="store_true", required=True)
    args = parser.parse_args()
    print(asyncio.run(migrate(args.source, os.environ.get("MONITOR_DATABASE_URL"))))

