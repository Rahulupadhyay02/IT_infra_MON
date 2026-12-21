"""Online SQLite snapshot and offline restore. Never replace an existing file."""

import argparse
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path


def copy_verified(source: Path, destination: Path):
    if any(Path(str(destination) + suffix).exists() for suffix in ("", "-wal", "-shm", "-journal")):
        raise FileExistsError("Choose a new database path with no sidecar files")
    uri = source.resolve().as_uri() + "?mode=ro"
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        staged = Path(tmp) / "copy.sqlite3"
        with closing(sqlite3.connect(uri, uri=True)) as original, closing(sqlite3.connect(staged)) as db:
            original.backup(db, pages=256)
            db.execute("PRAGMA journal_mode=DELETE")
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("Database integrity check failed")
            count = db.execute("SELECT COUNT(*) FROM samples").fetchone()[0]
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='monitor_state'").fetchone():
                mismatch = db.execute("""
                    WITH latest AS (SELECT host,MAX(captured) AS stamp FROM samples GROUP BY host)
                    SELECT host,stamp FROM latest EXCEPT SELECT host,captured FROM monitor_state
                """).fetchone()
                if mismatch:
                    raise ValueError("Latest capture and server state disagree")
        staged.chmod(0o600)
        # Publishing with a hard link fails atomically if another process created the path.
        os.link(staged, destination)
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    print(f"Verified {copy_verified(args.source, args.destination)} samples in the new database")

