# Phases 5 and 6 · Live monitoring and operations

The working copy is in `/Users/rahulupadhyay/Desktop/Project`. No live deployment, database migration or external alert destination is enabled by these changes.

## Choose a setup

| Setup | What to run | When to use it |
| --- | --- | --- |
| Existing Firebase dashboard | `npm run dev` with both monitoring flags unset | Legacy telemetry. The API features below require API mode. |
| FastAPI with local SQLite | API plus `VITE_MONITOR_SOURCE=api npm run dev` | Single-machine monitoring, including live updates, alerts and recovery |
| FastAPI with PostgreSQL and Redis | Docker Compose or separate services | Concurrent database writes and shared chart caching |

For either API setup, register your own machines in `hosts.json` using `hosts.example.json` as a template. Use a unique stable ID and a different random token of at least 32 printable ASCII characters without spaces per machine. Set each secret under the variable named by `token_env`. A host with no URL pushes samples to `POST /api/v1/hosts/{id}/samples`. For polling, set a trusted HTTPS endpoint and the same token on the agent. Inside a container, `127.0.0.1` refers to that container. Do not use the sample loopback agent URL for a remote machine.

The UI still uses the project's Firebase sign-in configuration in `src/config/firebase.ts`. Set `FIREBASE_PROJECT_ID` to the same project and use a viewer, operator or admin account. Keep agent, database, webhook and service-account credentials out of browser variables, build context and version control.

## Local API

Use Python 3.12 and Node 22.15. After configuring the registry, project ID and tokens in the API environment, run these commands from the project root.

```sh
source .venv/bin/activate
uv pip install -r requirements.txt
python -m uvicorn backend.api:app --host 127.0.0.1 --port 8000 --workers 1 --ws-max-size 8192
```

Run `VITE_MONITOR_SOURCE=api npm run dev` in another terminal. Open `http://127.0.0.1:3000/dashboard`. Vite forwards REST and WebSocket requests to the API. For non-container deployments the default is `var/monitor.sqlite3`. Set `MONITOR_DATABASE_URL` to a PostgreSQL connection URL to opt into PostgreSQL. Set `MONITOR_REDIS_URL` to a private Redis URL to enable shared chart caching and live invalidation. Use encrypted connections when services cross a trust boundary.

## Live updates and alerts

- **Live** means the WebSocket has accepted a monitoring identity. The browser sends a Firebase ID token as its first frame. The API sends only refresh signals and heartbeats. Reading data still requires an authorized HTTP request. Connections renew at expiry or after five minutes. **Polling** means the dashboard is using its ten-second HTTP fallback. A connection failure does not mark servers offline.
- New and late readings change a per-host revision. The cache key includes the revision and chart duration. Entries expire after ten seconds. Redis failures fall back to SQL. Redis is disposable.
- CPU over 90%, available memory below 2,000 MB, any measured disk over 90%, and missing samples for over three expected intervals trigger server-side alerts. The offline worker checks every five seconds. A machine with no retained reading stays in Waiting. Missing measurements do not resolve an existing threshold alert. Repeated or older captures cannot reopen an incident.
- **Alerts** shows the most recent 50 transitions per server. Local events remain in SQL. The optional webhook uses `MONITOR_WEBHOOK_URL` and, if supplied, `MONITOR_WEBHOOK_TOKEN` as a bearer token. Use an approved HTTPS receiver. HTTP is accepted only on loopback. Redirects are disabled. Enabling delivery affects new transitions only.
- Each event includes `id`, `host`, `rule`, `transition` and `occurred`. Receivers must deduplicate by `Idempotency-Key` and handle out-of-order arrivals. The queue uses expiring 45-second leases, a ten-second delivery deadline and exponential retries. Five failed delivery attempts mark an event failed. A worker interrupted after an external delivery may retry it. Drain pending jobs before rotating destinations, migrating or restoring.
- Run one scheduler per registry. With multiple API instances, use one worker-enabled instance and set `MONITOR_RUN_WORKERS=0` on additional instances. Use identical registry, PostgreSQL, Redis and webhook settings. Poll failure counts and process metrics are local to each process. The job queue handles alert delivery. It does not execute arbitrary automation tasks.

## Docker Compose

1. Install Docker with Compose. Create `hosts.json` and copy `runtime.env.example` to `runtime.env`. Add the matching per-host tokens. Leave both webhook values empty until a receiver is approved. On macOS or Linux, restrict the file with `chmod 600 runtime.env`.
2. In the root `.env` file or shell environment, set `FIREBASE_PROJECT_ID`, `POSTGRES_PASSWORD` and `MONITOR_DB_PASSWORD`. Generate **two different** random database passwords, for example with `openssl rand -hex 32` twice. Use alphanumeric values because the application password is interpolated into a URL. The administrator password is used by the database service. The API connects as an unprivileged database role. The init script runs on a new volume only. Rotate credentials in PostgreSQL itself for an existing volume.
3. Run the checks below. The host only publishes Nginx on loopback port 8080. The database, Redis and API have no published host ports. Redis is intended for an isolated Compose network with trusted containers.

```sh
docker compose config --quiet
docker compose up --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8080/readyz
```

Open `http://127.0.0.1:8080/dashboard`. Check that an unauthenticated request to `/api/v1/hosts` returns 401. For remote access place an HTTPS gateway in front, preserving Host, Origin and WebSocket upgrade headers. Keep a private network boundary. `docker compose down` stops the stack and keeps its database volume. Avoid removing volumes containing real data.

## Migration and rollback

Stop writers, drain webhook jobs and back up the source before moving databases. Use a **dedicated empty** PostgreSQL database. With `MONITOR_DATABASE_URL` exported in the shell, run the following from the project root.

```sh
python -m backend.backup var/monitor.sqlite3 var/before-migration.sqlite3
python -m backend.migrate var/before-migration.sqlite3 --apply
```

The migration reads the source in read-only mode, refuses an occupied target, copies batches in one transaction and checks row counts. Phase 4 sources initialize latest-host state without replaying historical alerts. Compare latest timestamps, charts and notification history before enabling writers. Normal startup applies retention, seven days by default. For rollback before resuming writes, unset `MONITOR_DATABASE_URL` and restart from the original SQLite file. After new writes, reconcile the new data before switching back. Never run two collectors for the same host.

## Backups and recovery

**SQLite** · Run `python -m backend.backup var/monitor.sqlite3 var/snapshot.sqlite3` while the API is live. Stop the API before restoring. Run `python -m backend.backup var/snapshot.sqlite3 var/restored.sqlite3`, verify the result, and set `MONITOR_DB=var/restored.sqlite3`. The command checks integrity and latest server timestamps and refuses to overwrite a database. The target filesystem must support hard links.

**PostgreSQL** · Run `sh scripts/backup.sh snapshot.dump` from the Compose directory. Run `sh scripts/verify-restore.sh snapshot.dump` to restore into a new temporary database, compare latest timestamps with server state and print row counts. The verification script removes only the database it created. For a real recovery, stop writers, restore into a new empty database with `pg_restore --exit-on-error --single-transaction --no-owner` as the application database owner, review outstanding notification jobs, then switch the connection URL. Keep the prior database until verification is complete. Encrypt backups and store a separate copy off the deployment host.

## Health and metrics

`GET /healthz` is liveness. `GET /readyz` checks SQL and background task status. A 503 requires investigating storage or worker failures. Readiness does not certify Firebase access, agent availability or webhook delivery. `GET /api/v1/metrics` requires a monitoring Firebase ID token in the Authorization bearer header and returns Prometheus text. Watch offline and waiting host counts, poll queue depth, Redis errors, HTTP 429/5xx counts and pending or failed notifications. Keep bearer tokens out of logs. Redis failure is a degraded mode and does not fail readiness.

## Verification evidence and limits

- Both frontend builds, lint, TypeScript, 12 frontend tests and 11 Firebase emulator tests passed. Python checks covered alert deduplication, retries, worker restart, cache invalidation, role checks, WebSocket messages, migration, health checks and SQLite recovery. Windows WMI collection requires a Windows runner.
- A local end-to-end test used Vite, Uvicorn, Redis, simulated Firebase verification and a loopback webhook. A synthetic CPU alert triggered a refresh and was recorded as delivered. No real webhook or Firebase credentials were used.
- `python -m backend.benchmark --hosts 1000 --rounds 5` completed 5,000 writes and 5,000 latest reads with a maximum of 16 concurrent pairs. An early run took 6.779 s with p95 writes of 23.3 ms. The final instrumented build took 9.352 s with p95 writes of 41.4 ms while other checks were running. The workload uses small synthetic payloads, in-process ASGI, SQLite and a test reader. It does not measure 1,000 simultaneous network clients, live Windows agents or production PostgreSQL capacity.
- PostgreSQL query and migration tests ran on PGlite with separate databases. Its socket adapter logged connection-close timeouts after the database operations. Native shared memory was unavailable. Docker Compose configuration and shell syntax were validated locally. The native PostgreSQL concurrency checks, container build and PostgreSQL backup drill are defined in `.github/workflows/ci.yml` and still need a Docker-capable runner. The frontend build also flags the existing Lottie dependency and a large sign-in chunk.
