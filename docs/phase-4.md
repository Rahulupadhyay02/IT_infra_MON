# Phase 4 · Multi-server monitoring

The working project is in `/Users/rahulupadhyay/Desktop/Project`. The dashboard is at `/dashboard`. Authentication still uses Firebase. A viewer, operator or admin role is required to read monitoring data.

## Enable the server registry

1. Complete the server registration steps in `docs/phase-3.md`. Copy `hosts.example.json` to `hosts.json` only if no registry exists. Replace the examples with real server IDs, polling intervals and agent URLs. Set each server's distinct token in the environment variable named by `token_env`. Omit the URL for push-only servers.
2. In the API process, configure `FIREBASE_PROJECT_ID` for the same Firebase project as the dashboard and provide Application Default Credentials. Keep credentials, private keys and agent tokens outside the frontend. Never put secrets into `VITE_*` variables.
3. Start one API process from the project root using the existing Python environment.

```sh
cd /Users/rahulupadhyay/Desktop/Project
source .venv/bin/activate
python -m uvicorn backend.api:app --host 127.0.0.1 --port 8000 --workers 1
```

4. In a second terminal, start the frontend.

```sh
cd /Users/rahulupadhyay/Desktop/Project
VITE_MONITOR_SOURCE=api npm run dev
```

5. Open `http://127.0.0.1:3000/dashboard` and sign in. For a persistent setting, put `VITE_MONITOR_SOURCE=api` in `.env.local` and restart Vite. Production builds need the same flag at build time and a same-origin HTTPS proxy for `/api/v1/`. Restart the API after changing the registry.

An existing `VITE_MONITOR_HOST_ID` also enables API mode and supplies the initial selection. Choosing a server saves its ID in this browser for this account and data source. A saved selection takes precedence over the initial ID. If the server is removed, the dashboard selects an available server.

## Read the dashboard

- Search or filter the server list, or select a server from the header. System Health, Alerts, reports and other monitoring pages follow the selected server. Inventory metadata still comes from Firebase.
- API mode uses WebSocket refresh signals with ten-second polling fallback. New sample revisions trigger fresh detail and chart requests. The refresh button also reloads the selected history, including late arrivals with older timestamps.
- The CPU, memory and first-volume disk cards show the latest available snapshot. A dash means the measurement was unavailable. The chart uses local time. Select 1h, 6h or 24h and toggle a metric in the legend.
- Historical points are averages of available values for each time bucket. Gaps between buckets longer than three reporting intervals break the line. Short interruptions within a bucket can be hidden by aggregation. The raw history endpoint is available for closer inspection.
- Offline alerts appear in the application. See the Phase 5 and 6 guide for optional webhook delivery and stored history.

| Status | Meaning |
| --- | --- |
| Online | The last sample is at most three configured intervals old. |
| Offline | Earlier data exists and the last sample is older than three intervals. Last readings remain visible. This indicates a reporting gap and does not prove a power failure. |
| Waiting | The registered server has never supplied a retained sample. |
| Unknown | The dashboard cannot verify status. Cached readings may remain visible during an outage. An access denial clears the affected data. |

## History endpoint

`GET /api/v1/hosts/{host_id}/series?minutes=60` accepts a Firebase ID token using the Bearer scheme. The window is 1 to 1,440 minutes, default 60. Results contain up to 120 chronological buckets for that registered ID. Each has `first`, `timestamp` (last capture), `count`, `cpu`, `memory` and `disk`. The three percentages are rounded to two decimal places. Missing disk readings are null. The database aggregates data before transmission. The endpoint reads raw snapshots within the requested window, so database work still depends on the capture rate and snapshot size.

## Firebase compatibility

Unset both `VITE_MONITOR_SOURCE` and `VITE_MONITOR_HOST_ID` and restart or rebuild to use Firebase telemetry. The live subscription reads the latest 100 records across all servers by database key. It groups records by instance ID, hardware serial number or hostname and assumes 30-second collection. A quiet server can leave that window. Use the API registry for a complete server list and longer history. Switching sources does not copy data between the stores.

## Verification

From the project root with the Python environment active, run `npm run check`, `python -m unittest discover -s tests -v`, `npm run test:rules` and `npm run test:ingestion`. The last two use a local Firebase emulator and require Java. To verify the API build, run `VITE_MONITOR_SOURCE=api npm run build`.

Local checks used simulated servers and disposable databases. Real agent credentials, deployment, production access and Windows WMI collection were outside these checks. The build reports a large lazy-loaded sign-in chunk and a warning from the Lottie animation dependency.
