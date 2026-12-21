"""Run one instance with python -m uvicorn backend.api:app --host 127.0.0.1."""

import asyncio
import hmac
import json
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

import firebase_admin
import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from firebase_admin import auth
from pydantic import AwareDatetime
from sqlalchemy.exc import OperationalError, TimeoutError as PoolTimeout

from .config import Registry, runtime_settings
from .events import Notifier
from .live import Live
from .operations import operations
from .store import Conflict, Store, utcnow
from .workers import MAX_BYTES, Poller


def bearer(authorization):
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Bearer token required", headers={"WWW-Authenticate": "Bearer"})
    return token


def reader(request: Request, authorization: str | None = Header(default=None)):
    """Run blocking Firebase verification in FastAPI's sync dependency pool."""
    token = bearer(authorization)
    return verify(request.app.state.firebase, token)


def verify(app, token):
    if app is None:
        raise HTTPException(503, "Configure FIREBASE_PROJECT_ID for dashboard access")
    try:
        claims = auth.verify_id_token(token, app=app)
    except (auth.InvalidIdTokenError, ValueError):
        raise HTTPException(401, "Invalid session") from None
    except Exception:
        raise HTTPException(503, "Unable to verify session") from None
    if claims.get("role") not in ("viewer", "operator", "admin"):
        raise HTTPException(403, "Monitoring role required")
    return claims


def create_app(registry=None, path=None, transport=None, *, database_url=None, redis_url=None,
               webhook=None, webhook_token=None, workers=True):
    @asynccontextmanager
    async def lifespan(app):
        # Explicit registries (tests and benchmark) never load local configuration.
        configured = registry is None
        env = runtime_settings() if configured else os.environ
        settings = registry or Registry.load(env)
        tokens = settings.credentials(env)
        live = Live(env.get("MONITOR_REDIS_URL") if configured else redis_url)
        target = env.get("MONITOR_WEBHOOK_URL") if configured else webhook
        secret = env.get("MONITOR_WEBHOOK_TOKEN") if configured else webhook_token
        run_workers = env.get("MONITOR_RUN_WORKERS", "1") == "1" if configured else workers
        store = Store(Path(path or env.get("MONITOR_DB", "var/monitor.sqlite3")),
                      settings.retention_days, deliver=bool(target), live=live,
                      intervals={h.id: h.interval for h in settings.hosts},
                      url=env.get("MONITOR_DATABASE_URL") if configured else database_url)
        app.state.live = live
        app.state.run_workers = run_workers
        app.state.store = store
        app.state.hosts = {host.id: host for host in settings.hosts}
        app.state.tokens = tokens
        app.state.admission = asyncio.Semaphore(settings.concurrency * 2)
        project = env.get("FIREBASE_PROJECT_ID")
        app.state.firebase = None
        try:
            if project:
                app.state.firebase = firebase_admin.initialize_app(
                    options={"projectId": project}, name="monitor-api")
            await store.start(prune=run_workers)
            live.start()
            async with httpx.AsyncClient(
                timeout=60, follow_redirects=False, trust_env=False, transport=transport,
                limits=httpx.Limits(max_connections=settings.concurrency),
            ) as client:
                poller = Poller(settings, tokens, store, client)
                app.state.poller = poller
                notifier = Notifier(store, client, target, secret)
                if run_workers:
                    poller.start()
                    poller.tasks.append(asyncio.create_task(poller.watch()))
                    if target:
                        for _ in range(min(settings.concurrency, 4)):
                            poller.tasks.append(asyncio.create_task(notifier.run()))
                try:
                    yield
                finally:
                    await poller.stop()
        finally:
            await live.close()
            await store.close()
            if app.state.firebase:
                firebase_admin.delete_app(app.state.firebase)

    app = FastAPI(title="Infrastructure monitoring", version="1.0", lifespan=lifespan)
    operations(app, reader)

    @app.get("/healthz")
    async def health():
        return {"status": "ok"}

    @app.websocket("/api/v1/live")
    async def stream(socket: WebSocket):
        origin = socket.headers.get("origin")
        try:
            allowed = not origin or urlsplit(origin).netloc == socket.headers.get("host")
        except ValueError:
            allowed = False
        if not allowed:
            await socket.close(code=1008)
            return
        await socket.accept()
        live = app.state.live
        wake = asyncio.Event()
        disconnect = None
        try:
            try:
                async with asyncio.timeout(8):
                    token = await socket.receive_text()
                    if len(token) > 8192:
                        raise ValueError()
                    claims = await asyncio.to_thread(verify, app.state.firebase, token)
            except (HTTPException, TimeoutError, ValueError, KeyError):
                await socket.close(code=4403)
                return
            live.listeners.add(wake)
            expires = min(time.time() + 300, claims.get("exp", time.time() + 300))
            disconnect = asyncio.create_task(socket.receive())
            disconnect.add_done_callback(lambda _: wake.set())
            await socket.send_json({"type": "ready"})
            while time.time() < expires:
                try:
                    await asyncio.wait_for(wake.wait(), timeout=min(15, expires - time.time()))
                except TimeoutError:
                    pass
                if disconnect.done():
                    if disconnect.result()["type"] != "websocket.disconnect":
                        await socket.close(code=1008)
                    return
                if time.time() >= expires:
                    break
                kind = "refresh" if wake.is_set() else "heartbeat"
                wake.clear()
                async with asyncio.timeout(5):
                    await socket.send_json({"type": kind})
                await asyncio.sleep(1)
            await socket.close(code=1000)
        except (WebSocketDisconnect, TimeoutError, OSError):
            pass
        finally:
            live.listeners.discard(wake)
            if disconnect:
                disconnect.cancel()
                await asyncio.gather(disconnect, return_exceptions=True)

    @app.get("/api/v1/hosts/{host_id}/notifications", dependencies=[Depends(reader)])
    async def notifications(host_id: str):
        if host_id not in app.state.hosts:
            raise HTTPException(404, "Unknown host")
        return await app.state.store.notifications(host_id)

    @app.post("/api/v1/hosts/{host_id}/samples")
    async def ingest(host_id: str, request: Request, response: Response,
                     authorization: str | None = Header(default=None)):
        token = bearer(authorization)
        expected = app.state.tokens.get(host_id)
        if not expected or not hmac.compare_digest(token.encode(), expected.get_secret_value().encode()):
            raise HTTPException(401, "Invalid agent identity")
        gate = app.state.admission
        if gate.locked():
            raise HTTPException(429, "Busy", headers={"Retry-After": "1"})
        async with gate:
            body = bytearray()
            try:
                async with asyncio.timeout(15):
                    async for chunk in request.stream():
                        if len(body) + len(chunk) > MAX_BYTES:
                            raise HTTPException(413, "Sample too large")
                        body.extend(chunk)
                inserted = await app.state.store.insert(host_id, json.loads(body))
            except TimeoutError:
                raise HTTPException(408, "Request body timed out") from None
            except (ValueError, RecursionError, OverflowError):
                raise HTTPException(422, "Invalid monitoring snapshot") from None
            except Conflict:
                raise HTTPException(409, "A different sample already has this capture time") from None
            except (OperationalError, PoolTimeout):
                raise HTTPException(503, "Storage busy", headers={"Retry-After": "1"}) from None
        response.status_code = 201 if inserted else 200
        return {"inserted": inserted}

    @app.get("/api/v1/hosts", dependencies=[Depends(reader)])
    async def hosts():
        states = await app.state.store.states()
        now = utcnow()
        result = []
        for host in app.state.hosts.values():
            state = states.get(host.id, {})
            stamp = state.get("captured")
            poll = app.state.poller.state[host.id]
            age = (now - datetime.fromisoformat(stamp)).total_seconds() if stamp else None
            result.append({
                "id": host.id, "last_sample": stamp, "revision": state.get("revision"), "interval": host.interval,
                "stale": age is None or age > host.interval * 3,
                "poll_failures": poll.failures, "last_poll_error": poll.last_error,
            })
        return result

    @app.get("/api/v1/hosts/{host_id}/history", dependencies=[Depends(reader)])
    async def history(host_id: str, limit: int = Query(6, ge=1, le=100),
                      before: AwareDatetime | None = None):
        if host_id not in app.state.hosts:
            raise HTTPException(404, "Unknown host")
        return await app.state.store.history(host_id, limit, before)

    @app.get("/api/v1/hosts/{host_id}/series", dependencies=[Depends(reader)])
    async def series(host_id: str, minutes: int = Query(60, ge=1, le=1440)):
        if host_id not in app.state.hosts:
            raise HTTPException(404, "Unknown host")
        return await app.state.live.series(app.state.store, host_id, minutes)

    @app.get("/api/v1/hosts/{host_id}/latest", dependencies=[Depends(reader)])
    async def latest(host_id: str):
        samples = await history(host_id, 1)
        if not samples:
            raise HTTPException(404, "No samples for host")
        return samples[0]

    return app


app = create_app()
