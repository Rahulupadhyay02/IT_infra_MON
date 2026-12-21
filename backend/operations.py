"""Public readiness discloses no hosts. Detailed metrics require a monitoring identity."""

import asyncio
import time
from collections import Counter
from datetime import datetime

from fastapi import Depends, HTTPException, Response
from sqlalchemy import text

from .store import utcnow


def operations(app, reader):
    responses = Counter()
    started = time.monotonic()

    @app.middleware("http")
    async def measure(request, call_next):
        try:
            response = await call_next(request)
        except Exception:
            responses[500] += 1
            raise
        responses[response.status_code] += 1
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/readyz")
    async def readiness():
        try:
            async with asyncio.timeout(2), app.state.store.engine.connect() as conn:
                await conn.execute(text("SELECT 1 FROM samples LIMIT 1"))
        except Exception:
            raise HTTPException(503, "Storage unavailable") from None
        if any(t.done() for t in app.state.poller.tasks + app.state.live.tasks):
            raise HTTPException(503, "Background task stopped")
        return {"status": "ready"}

    @app.get("/api/v1/metrics", dependencies=[Depends(reader)])
    async def metrics():
        store, live, poller = app.state.store, app.state.live, app.state.poller
        async with store.engine.connect() as conn:
            counts = dict((await conn.execute(text("""
                SELECT delivery,COUNT(*) FROM notifications GROUP BY delivery
            """))).all())
        states = await store.states()
        now = utcnow()
        stale = sum(
            (now - datetime.fromisoformat(states[h.id]["captured"])).total_seconds() > 3 * h.interval
            for h in app.state.hosts.values() if h.id in states
        )
        values = {
            "uptime_seconds": int(time.monotonic() - started),
            "registered_hosts": len(app.state.hosts),
            "offline_hosts": stale,
            "waiting_hosts": len(app.state.hosts.keys() - states.keys()),
            "websocket_clients": len(live.listeners),
            "redis_enabled": int(live.redis is not None),
            "cache_hits_total": live.hits,
            "cache_misses_total": live.misses,
            "redis_errors_total": live.errors,
            "workers_enabled": int(app.state.run_workers),
            "poll_queue_depth": poller.queue.qsize(),
            "poll_failing_hosts": sum(p.failures > 0 for p in poller.state.values()),
        }
        lines = [f"monitor_{key} {value}" for key, value in values.items()]
        for state in ("local", "pending", "sending", "sent", "failed"):
            lines.append(f'monitor_notifications{{delivery="{state}"}} {counts.get(state, 0)}')
        for status, count in sorted(responses.items()):
            lines.append(f'monitor_http_requests_total{{status="{status}"}} {count}')
        return Response("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4")

