# IT_infra_MON engineering review

[main · ec5ba90](https://github.com/Rahulupadhyay02/IT_infra_MON/tree/ec5ba90f71485b7b9de053239a0bf34f3a533ba9) · 21 December 2026

**First milestone — two Windows hosts, one trustworthy dashboard.** A user should be able to switch between machines, see actual measurements from each, and tell when one stops reporting. That milestone exercises the Python agent, ingestion, storage, concurrent updates and React in one release.

## What I verified

| Check | Result |
| --- | --- |
| Python source compilation | `agent.py` fails at line 208. `monitor_fetcher.py` parses. |
| Locked dependencies and production build | `npm ci --ignore-scripts --no-audit --no-fund` and `npm run build` passed on Node 22.15.0. |
| Type checking | `tsc -p tsconfig.app.json --noEmit` returned 73 diagnostics. 65 concern unused code and eight concern types or props. |
| Lint | `npm run lint` stopped while loading the TypeScript unused-expressions rule. A separate run on TS and TSX with explicit rule options reported 70 unused variables, 34 explicit uses of `any`, eight suppression comments and one effect warning. These overlap with TypeScript diagnostics. |
| Offline checks | Ran the actual hook callback, overview effect and ticket update handler with synthetic inputs and in-memory substitutes for React state and database calls. Results below. |
| Coverage limits | No live infrastructure, Firebase data or deployed rules were accessed. Windows collection, browser interaction, real database concurrency and load remain unverified. No automated test suite or CI workflow was found in the checkout. |

## Release blockers

### 1. Restore collection and reject bad samples

[agent.py L204–226](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/agent.py#L204-L226) splits two quoted strings across physical lines. The first syntax error prevents Flask from starting on any OS. Repair both separators. Normalize line endings and test empty output, two jobs and a failed command. Put WMI initialization behind a Windows adapter so parsing and normalization tests run on other platforms. Pin Python dependencies and add a Windows smoke test.

[monitor_fetcher.py L16–34](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/monitor_fetcher.py#L16-L34) decodes JSON before checking HTTP success and stores it without checking its shape. A JSON error response can displace a valid reading. Require a successful status, validate a versioned payload, retain the last good sample on failure and record the failure separately. Keep collection time and ingestion time distinct. Expose stale data in the UI.

**Acceptance test** — a valid sample followed by a timeout, a JSON error response and a partial payload leaves the valid sample visible with its original time and a clear warning.

### 2. Give every host its own latest reading and history

The [fetcher](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/monitor_fetcher.py#L23-L26) appends a full snapshot under a timestamp. The [React hook](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/hooks/useFirebaseData.ts#L114-L151) subscribes to the whole monitoring tree, sorts every timestamp and keeps just the newest entry. The [report](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/Report.tsx#L122-L128) and [inventory](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/AssetInventoryPage.tsx#L214-L239) then iterate that single entry. Inventory can still show separate manual metadata.

**Reproduced locally** — samples from A, B, then A left only A in the hook’s telemetry output. The [overview](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/OverviewPage.tsx#L24-L57) turned the last 55% CPU value into six readings of 55% and labeled the chart as 90 minutes of history. Receipt time also makes old data look fresh after a reload.

Keep Firebase for the first iteration. Use a stable provisioned host ID, separate metadata from telemetry, and give each screen a bounded read.

| Data | Proposed path | Read pattern |
| --- | --- | --- |
| Fleet list | `hostSummaries/{hostId}` | Small paged rows with name, status, last sample time and key metrics |
| Current details | `latest/{hostId}` | One selected host, updated only by a newer sample |
| History | `history/{hostId}/{sampleId}` | Index by capture time and bound both the time range and point count |
| Asset metadata | `assets/{assetId}` | Independent of telemetry availability, with an optional host link and revision |

Assign a stable sample ID before retrying delivery. Keep late samples in history while protecting the latest record with a conditional write using an ordered per-host version. Define how ordering survives restarts. Reconcile interrupted writes. Backfill verified host mappings into a new namespace, compare both read paths, then switch readers. Retain the original data until reconciliation passes.

**Acceptance test** — replay A1, B1, A2, A2, A1. Expect two hosts, three historical records and A2 still current. Reload the page and verify the same timestamps. With one sample, draw one point. Show gaps when a host goes offline.

### 3. Prevent lost updates and accidental record replacement

| Evidence | Failure mode | Change and regression test |
| --- | --- | --- |
| [Helpdesk replies](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/IT_TicketPage.tsx#L53-L70) | Two replies based on the same comments array each replace the entire array. With one original comment, the in-memory merge retained only the original and the second reply. | Append under unique comment IDs. Apply status transitions conditionally and avoid sending an unchanged status. Two sessions must retain both replies even when one also changes status. Migrate existing array readers. |
| [Asset creation and editing](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/AssetInventoryPage.tsx#L287-L355) | Two clients can both pass the local ID check. Saves also resend unchanged fields from stale forms. | Use atomic create-if-absent and revision-checked edits. Send changed fields only. Two creates for one ID must yield one success and one visible conflict. |
| [Custom asset fields](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/AssetInventoryPage.tsx#L40-L44) and [removal](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/AssetInventoryPage.tsx#L412-L423) | Values become strings, including the manual creation flag. Removing a field from the form omits it from the update, leaving the old database key. | Keep system fields typed and separate from custom data. Track removed keys explicitly. Save, reload and confirm deleted keys stay gone and booleans remain booleans. |
| [Asset deletion](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/AssetInventoryPage.tsx#L361-L397) | Deletion compares multiple names and identifiers against only the visible snapshot. Older history remains and can bring back the asset. Shared names can match an unrelated record. | Archive by immutable ID. Define telemetry retention independently. Test two hosts with the same name, multiple timestamps and one archived host that keeps reporting. |
| [Task editor](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/EditAutomationTaskPage.tsx#L60-L98) | Any task-list refresh can reset the open draft. Save replaces `createdBy` with the editor and resends the entire form. | Initialize once per task, preserve unsaved changes, use a revision and separate `updatedBy`. Change another task while typing and verify the draft survives. |

## Backend and scalability

[Collection](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/agent.py#L261-L276) runs ten functions sequentially inside each request. The CPU sample waits one second, [network collection](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/agent.py#L144-L160) enumerates connections five times, and four external commands have no timeout. A slow command can hold up unrelated measurements. The fetcher sleeps 30 seconds **after** processing, so actual intervals include processing time.

1. Run one scheduled sampler per host. Cache its latest complete or explicitly partial result. Serve cached data to concurrent readers. Take one connection snapshot and derive all counts from it.
2. Separate fast CPU and memory sampling from slower disk, backup and inventory checks. Apply per-check deadlines, bounded workers and a no-overlap policy. Preserve each measurement’s timestamp and error state.
3. Add retry backoff with jitter, a bounded local buffer and explicit handling for dropped samples. Track collection duration, sample age, failed checks, retries and backlog.
4. At an assumed 30-second cadence, one host produces 2,880 samples per day. At 100 hosts that is 288,000 samples per day, about 3.33 per second on average. At an illustrative 10 KiB per sample this is about 2.75 GiB per day before indexes or replication. Measure real sizes, stagger schedules, keep raw history for a defined window and roll up older data.
5. Test with synthetic hosts in an isolated environment. Compare 1, 10 and 100 hosts, then add concurrent readers. Record p95 sample age, initial bytes read, storage growth and missed intervals. A dashboard open should cost about the same with 30 days of history as with one day for a fixed chart range.

A separate queue becomes useful if ingestion falls behind during bursts. Consider time-series storage if retention or cross-host analysis becomes expensive. Measure those pressures before adding infrastructure.

## Defensive controls to verify before deployment

The checkout contains Firebase client setup but no deployed rules evidence. The following are implementation and verification priorities. They do not establish what an outside user can access.

- **Agent and transport.** Use a private authenticated channel with TLS and a distinct identity for each agent. Prefer outbound submission to a trusted ingestion service. Limit browser origins if browsers need access. Run the collector with only the permissions required by enabled checks.
- **Database policy.** Version rules alongside code. Enforce owner and helpdesk permissions in trusted policy, keep telemetry writes limited to ingestion, and scope [ticket reads](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/TicketPage.tsx#L35-L51) by owner. In an emulator verify anonymous, owner, other user, helpdesk and agent roles against the expected read and write matrix.
- **Credentials and privacy.** Use managed service credentials outside the checkout, a read-only monitoring account for MySQL and sanitized error codes. Keep credentials out of command arguments. Firebase browser configuration identifies the app and is distinct from a private Admin SDK key. Remove full ticket and telemetry payloads from console logs. Restrict report fields to what the recipient needs.
- **Accountability.** Record actor, server time, revision and operation for changes to assets, ticket status and jobs. Test restore and audit history before enabling permanent deletion.

## Frontend and feature accuracy

- **Monitoring subscriptions.** [App.tsx](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/App.tsx#L41-L64) waits on a telemetry subscription even for unrelated pages. Ten pages call the same hook separately. Share narrowly scoped subscriptions and invoke only each listener’s unsubscribe callback. The broad [cleanup](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/hooks/useFirebaseData.ts#L174-L178) can detach other consumers. Verify navigating away from one consumer leaves another live. [Scheduled jobs](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/ScheduledJobsPage.tsx#L21-L30) also calls the same task hook twice.
- **Health and charts.** [System health](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/SystemHealthPage.tsx#L40-L66), [load balancers](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/LoadBalancersPage.tsx#L48-L71) and [patches](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/PatchManagementPage.tsx#L49-L85) contain fixed statuses. [CloudWatch](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/CloudWatchPage.tsx#L34-L50) labels established and TIME_WAIT socket counts as traffic direction. Show measured values with units and source, or mark the integration as unavailable. Use explicit service probes and allow an unknown state.
- **Alerts and jobs.** [Alerts](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/AlertsPage.tsx#L23-L102) are calculated in the page. Persist incidents by host and rule in a worker if alerts must work with the browser closed. The [task hook](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/hooks/useAutomationTasks.ts#L54-L72) stores schedules. No executor was found. Label this as task tracking until a worker supports unique run IDs, retries and execution history.
- **PDF reports.** The [export effect](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/Pages/Report.tsx#L130-L175) depends on live data and waits a fixed 1.2 seconds. A new reading can start a second export. Freeze a host-specific dataset at click time, await chart readiness, clear busy state on failure and test that a live refresh still produces one file.
- **Navigation and overrides.** Eight [search entries](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/hooks/useSearchIndex.ts#L261-L322) reference an unregistered EC2 route. Derive tabs, sidebar and search from one route list. Point Home to `/dashboard`. [IntroVideo](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/components/IntroVideo.tsx#L35-L79) uses one shared visit flag. Use a per-browser preference. [Global CSS](https://github.com/Rahulupadhyay02/IT_infra_MON/blob/ec5ba90f71485b7b9de053239a0bf34f3a533ba9/src/index.css#L133-L184) forces rounded corners on white surfaces and redefines `fadeIn` from line 8. Scope visual styles to components and remove global 80% zoom.
- **Maintenance and speed.** Consolidate the unused standalone dashboard layout with the active layout in App. Share add/edit task form definitions. Split the 1,091-line inventory page into data access, forms, exports and presentation. The build emitted a 78.92 MB video, 7.23 MB sign-in background and 1.41 MB minified main JS bundle. These are asset sizes, not measured page transfer. Make video optional, optimize the image and measure route loads.

## Suggested pull request order

1. **Make the baseline reproducible.** Repair Python syntax, add parser fixtures, lock dependencies, restore lint and separate build from type checking in CI. Fix the eight substantive type errors before unused-code cleanup.
2. **Protect records.** Add policy tests, atomic ticket replies, conditional asset writes, archive behavior and draft protection. Verify with two independent clients.
3. **Ship multi-host monitoring.** Add the sampler, validated ingestion, stable IDs, bounded history and a host selector with sample age. Replay duplicate and late data before switching readers.
4. **Make every screen truthful.** Replace fixed health indicators, freeze report snapshots and distinguish planned integrations from working features. Add navigation and offline-state tests.
5. **Measure scale.** Run the synthetic workload, set retention from the measured storage budget and document results. Update the README to match verified capabilities.
