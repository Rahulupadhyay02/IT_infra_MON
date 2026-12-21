# Phase 3 · Multi-server backend

The FastAPI service accepts Windows monitoring snapshots, stores them in a local SQLite database and exposes authenticated per-server history. The original Firebase collector is still available. Select one collection path for a given host to avoid running its expensive Windows probes twice.

## Try it without connecting infrastructure

From the Desktop project root, use the existing Python 3.12 environment on this Mac. For a fresh checkout follow the installation section in the README first.

```sh
source .venv/bin/activate
python -m unittest discover -s tests -v
python -m backend.benchmark --hosts 100 --rounds 10
```

The benchmark uses a temporary database, generated credentials, synthetic snapshots and an in-process HTTP client. It cannot contact a real agent or Firebase. The normal API always verifies dashboard access. Only the isolated benchmark instance substitutes the read permission check.

## Register hosts

1. Copy `hosts.example.json` to `hosts.json`. Remove the examples you do not use. Choose a stable ID for each server. Keep the same ID if the hostname changes. Reusing an ID for different hardware combines its history.
2. Set the environment variable named in each `token_env` on the API machine. Use a distinct random token for each host. Generate one with `python -c "import secrets; print(secrets.token_urlsafe(32))"` and store it in a secret manager. Keep these values out of the registry, browser and Git. The service rejects duplicate IDs, duplicate secrets and missing secrets.
3. For polling, set `url` to the agent's full endpoint. The Windows agent reads its own secret from `MONITOR_AGENT_TOKEN`. Loopback HTTP is supported for same-machine testing. Use HTTPS with a trusted certificate for remote agents. Outbound requests do not follow redirects.
4. For push-only integrations omit `url`. An external publisher must POST the agent's complete JSON snapshot to its own endpoint with the per-host bearer token. The supplied Windows agent supports polling directly.
5. Restart the API after editing the registry or rotating a token. Only local configuration controls outbound requests. Removing an ID disables access to its stored readings and leaves them subject to retention.

## Start the API and connect the dashboard

Set `FIREBASE_PROJECT_ID` to the project used by the React app. Configure Firebase Application Default Credentials in the service environment. This service verifies Firebase ID tokens for viewer, operator and admin roles. Without the project ID it still collects samples and refuses dashboard reads.

```sh
python -m uvicorn backend.api:app --host 127.0.0.1 --port 8000 --workers 1
```

Use one process per database and registry. Each process starts a scheduler. The development server is local only. For a remote installation terminate HTTPS at a trusted reverse proxy and route `/api/v1/` to this service. Protect the database directory and its WAL files as sensitive telemetry.

For the [Phase 4 dashboard](phase-4.md), set `VITE_MONITOR_SOURCE=api` in `.env.local` and restart Vite or rebuild. The existing `VITE_MONITOR_HOST_ID` flag also enables the API and now sets only the initial server. Vite proxies same-origin requests to port 8000. Both telemetry stores remain independent. Inventory metadata, authentication, ticketing and automation continue to use Firebase.

## API reference

| Method and path | Authorization | Behavior |
| --- | --- | --- |
| GET /healthz | None | Process liveness only |
| GET /api/v1/hosts | Firebase ID token | Registered IDs, expected interval, latest time, staleness and polling failures |
| GET /api/v1/hosts/{id}/latest | Firebase ID token | Latest capture or 404 |
| GET /api/v1/hosts/{id}/history | Firebase ID token | Newest first. Use limit from 1 to 100, default 6. Pass the final row's timestamp as the exclusive, URL-encoded before cursor. |
| GET /api/v1/hosts/{id}/series | Firebase ID token | Up to 120 time buckets per server. Use minutes from 1 to 1440, default 60. |
| POST /api/v1/hosts/{id}/samples | Per-host token | 201 for a new capture, 200 for a matching replay, 409 for different content at the same time |

Use the Authorization header with the Bearer scheme. The agent response in `agent.py` defines the payload. Times must be timezone-aware. Capture time is normalized to UTC microseconds. One host can store one distinct snapshot per capture instant. Synchronize clocks on all hosts. Samples older than retention or more than two minutes ahead are rejected. A later arrival with an earlier timestamp never replaces the newest reading.

## Operational limits

- `MONITOR_HOSTS` overrides the registry path. `MONITOR_DB` overrides `var/monitor.sqlite3`. Both paths are relative to the launch directory unless absolute.
- The registry defaults to eight polling workers, bounded HTTP connections, a bounded waiting queue and at most sixteen concurrent push submissions. Each host has at most one scheduled request in flight. Failures back off up to eight polling intervals. Timeouts, rate limits and transient server failures are retried up to three total attempts. A bad sample never replaces a good one. Unsuccessful polls are recorded as failures, with no persistent delivery queue.
- The API accepts at most 512 KiB per sample. On 429 or 503 retry the identical snapshot after the indicated delay. Correct validation errors before retrying. Write requests return success after the database transaction commits.
- SQLite uses write-ahead logging, a pool of five connections and serialized writes. Seven days of raw history are retained by default. Expiration runs at startup and hourly in batches of 500. A host becomes stale after three expected intervals without a fresh capture.
- This is a single-machine design. Production capacity depends on sample sizes, disk speed, retention, network latency, Windows collection time and read concurrency. Test those conditions before choosing a production host count.

## Local performance check

Measured on this Mac with ten rounds, up to 16 concurrent write/read pairs and small synthetic snapshots. Each pair writes one sample and fetches the latest value for that host. The script checks the returned host and final row counts. The measurement excludes network transit, Windows collection, external identity verification and browser rendering.

| Hosts | Writes | Reads | Elapsed | p95 write |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 10 | 10 | 0.016 s | 1.5 ms |
| 10 | 100 | 100 | 0.098 s | 10.0 ms |
| 100 | 1,000 | 1,000 | 0.909 s | 13.9 ms |

A separate loopback check started Uvicorn, checked liveness, verified unauthenticated reads were denied, and submitted the same sample twice. The server returned 201 then 200 and shut down cleanly.
