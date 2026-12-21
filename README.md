# IT Infrastructure Monitoring System

A comprehensive React-based web application for real-time IT infrastructure monitoring, system health tracking, and automated task management.

## Start FastAPI locally

From the project root with the Python environment activated, run the setup command **once on a fresh checkout**. Supply the same Firebase project ID used by the frontend. Skip setup if you already have a registry and tokens.

```sh
python -m backend.setup_local --project-id YOUR_FIREBASE_PROJECT_ID
python -m uvicorn backend.api:app --host 127.0.0.1 --port 8000 --workers 1 --ws-max-size 8192
```

Setup creates a push-only server named `local-01` in `hosts.json` and a private agent token in `runtime.env`. Both files are ignored by Git. FastAPI reads the file on startup, and shell variables take precedence. The agent token is separate from your Firebase login. Check `http://127.0.0.1:8000/readyz` for readiness. The dashboard waits for the first agent sample.

## Choose a monitoring backend

- **Phases 5 and 6** · [Live monitoring, alert delivery, PostgreSQL migration, Redis, Docker and recovery](docs/phase-5-6.md). The new services are opt-in.
- **Phase 3** · [FastAPI setup, server registration, API reference and measured performance](docs/phase-3.md). Run `python -m backend.benchmark --hosts 100 --rounds 10` in the activated environment to try it offline.
- **Phase 4** · [Dashboard setup, server selection, history and offline status](docs/phase-4.md). Use `VITE_MONITOR_SOURCE=api npm run dev` with the configured API running.
- **Firebase** · The original telemetry path remains the default when both `VITE_MONITOR_SOURCE` and `VITE_MONITOR_HOST_ID` are unset. The installation steps below describe this mode.

The [initial engineering review](docs/initial-review.md) describes the original commit before the Phase 1–4 changes.

## 🚀 Features

### Core Monitoring
- **Real-time System Metrics**: CPU, Memory, Disk, and Network monitoring
- **Server Health Tracking**: Comprehensive server information and status monitoring
- **Process Management**: Monitor running processes and system services
- **Network Analytics**: Connection tracking, port monitoring, and DNS analysis
- **Storage Monitoring**: Disk usage, SMART status, and backup monitoring

### Dashboard & Analytics
- **Interactive Dashboards**: Real-time metrics visualization with charts
- **System Health Overview**: Status indicators for all system components
- **Performance Analytics**: Historical data tracking and trend analysis
- **Custom Reports**: PDF generation with detailed system reports

### IT Management
- **Ticket Management**: IT support ticket creation and tracking
- **Asset Inventory**: Comprehensive asset tracking and management
- **Automation Tasks**: Automated task scheduling and execution
- **Patch Management**: System update and patch tracking
- **Scheduled Jobs**: Cron job monitoring and management

### Security & Compliance
- **Security Diagnostics**: System security assessment and monitoring
- **Firewall Status**: Network security monitoring
- **CloudWatch Integration**: AWS CloudWatch metrics integration
- **Load Balancer Monitoring**: Load balancer health and performance

## 🛠️ Technology Stack

### Frontend
- **React 18** with TypeScript
- **Vite** for fast development and building
- **Tailwind CSS** for modern, responsive UI
- **Recharts** for data visualization
- **React Router** for navigation
- **Firebase** for authentication and real-time data

### Backend
- **FastAPI, HTTPX and SQLAlchemy** for asynchronous collection and per-host history
- **Python Flask** API server
- **psutil** for system metrics collection
- **WMI** for Windows system information
- **Firebase Admin SDK** for data storage

### Key Libraries
- **lucide-react**: Modern icon library
- **lottie-react**: Animation support
- **fuse.js**: Fuzzy search functionality
- **html2canvas & jsPDF**: Report generation
- **date-fns**: Date manipulation

## 📁 Project Structure

```
IT_infra_MON/
├── src/
│   ├── components/
│   │   ├── Charts/           # Data visualization components
│   │   ├── Dashboard/        # Dashboard UI components
│   │   ├── Monitoring/       # System monitoring components
│   │   ├── Pages/           # Application pages
│   │   ├── Header/          # Navigation headers
│   │   ├── Sidebar/         # Sidebar navigation
│   │   └── Footer/          # Footer components
│   ├── hooks/               # Custom React hooks
│   ├── types/               # TypeScript type definitions
│   ├── config/              # Configuration files
│   └── assets/              # Static assets (images, videos, animations)
├── backend/                 # Async polling, ingestion, storage and load checks
├── agent.py                 # Flask API server for system monitoring
├── monitor_fetcher.py       # Data collection and Firebase integration
└── package.json             # Frontend dependencies
```

## Getting started

Use Node.js 22.15.0 and Python 3.12 to match CI. The dashboard and offline tests run on macOS, Linux and Windows. Live collection requires a Windows host with WMI and an English-language Task Scheduler for backup parsing.

### Install and run the checks

From the repository root, create and activate a Python virtual environment.

```sh
python -m venv .venv
source .venv/bin/activate
```

In Windows PowerShell, activate it with `.venv\Scripts\Activate.ps1`. Use `python3.12` or `py -3.12` to create it if your default Python differs.

```sh
python -m pip install -r requirements.txt
python -m pip check
python -m compileall -q agent.py agent_auth.py monitor_fetcher.py scripts backend
python -m unittest discover -s tests -v
npm ci --ignore-scripts
npm run check
```

The checks run without a Firebase account, a service key or a running agent. The WMI smoke test runs only on Windows. The remaining backend tests use local fixtures, a Flask test client and mocked external calls. The frontend checks run lint, both TypeScript projects, alert tests and a Vite production build. GitHub Actions repeats these checks on pushes and pull requests.

To refresh the Python lock after changing `requirements.in`, run `uv pip compile requirements.in --python-version 3.12 --universal --no-emit-index-url --no-header -o requirements.txt` and test both platforms.

### Run the application in Firebase mode

1. Configure the browser project in `src/config/firebase.ts`. Use a development Firebase project with Authentication and Realtime Database enabled. Review database permissions before using real data.
2. Generate a separate token for each agent with `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Store it in a secret manager. Supply the same `MONITOR_AGENT_TOKEN` to the Windows agent and its fetcher. Run `python agent.py` on Windows. The development server listens on loopback only. For remote polling use a private HTTPS reverse proxy that forwards the Authorization header. The fetcher rejects redirects.
   MySQL collection is optional. To enable it, configure a local MySQL login path for a read-only monitoring account and supply its name as `MONITOR_MYSQL_LOGIN_PATH` to the agent.
3. In a separate terminal, set the fetcher environment variables below. Run `python monitor_fetcher.py` only when ready to write snapshots. The fetcher waits 30 seconds after each attempt.
4. Run `npm run dev` and open `http://localhost:3000`.

| Fetcher setting | Value |
| --- | --- |
| `MONITOR_AGENT_TOKEN` | Same random bearer token as the agent, at least 32 printable ASCII characters without spaces |
| `MONITOR_URL` | Full agent URL including `/api/server-info`. Use loopback on the same machine or a protected HTTPS endpoint remotely. |
| `FIREBASE_DATABASE_URL` | Realtime Database URL for the same project as the browser |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to a service account file outside the repository, if managed Application Default Credentials are unavailable |

The Python process reads its environment directly. An existing deployment that previously relied on the hardcoded URL and key filename needs these settings before restarting. Never put an Admin SDK key in frontend code.

### System Health readings

The Windows agent sends memory and volume sizes in MiB. PowerShell returns physical disk sizes in bytes. System Health displays GiB (1,073,741,824 bytes) and also shows decimal GB (1,000,000,000 bytes) for physical disks. A mounted volume can be smaller than its disk. Combined storage usage divides total used space by total mounted capacity and excludes physical disk rows.

After updating the frontend, existing snapshots use the corrected units. Restart the updated Windows agent for timed logical CPU readings, running services and configured DNS servers. Earlier agents supplied placeholder DNS values and untimed CPU readings. Service and DNS queries require WMI access. A missing reading appears as a dash or an unavailable message. Process CPU is measured per logical processor and can exceed 100%.

## Access control and data integrity

Firebase Realtime Database rules in `database.rules.json` enforce permissions. The UI reads the same role from a Firebase Auth ID token. Unknown or missing human roles default to requester. No email address grants privileges. Every human role can view its own profile and create, read and edit its own tickets.

| Role | Additional access |
| --- | --- |
| Requester | None |
| Viewer | Read monitoring, inventory and reports |
| Operator | Viewer access plus asset changes, archiving and automation task management |
| Helpdesk | Read all tickets, append replies and change ticket status |
| Admin | Operator and helpdesk permissions |

The Python fetcher supplies an ingestion identity through the Admin SDK database override. It can append snapshots only. This limits the app's database requests. The underlying service credential remains privileged and must be protected separately. The Flask agent is still a private development endpoint. Firebase rules apply to database traffic only.

### Local policy checks

With Node, the Python virtual environment and Java 21 active, run `npm run test:rules` and `npm run test:ingestion` separately. Both commands launch the database emulator at 127.0.0.1 port 9000 with a demo project. The first run downloads the emulator. Denied operations are expected in permission tests. The Python test uses the actual Admin SDK and no production credentials. No tests require the live database.

### Staged rollout

1. Use a separate Firebase project with Email/Password authentication and a Realtime Database. Compare its existing rules and export a backup before any deployment. This rules file denies unspecified paths and replaces the target database rules when published.
2. From a trusted administrator environment, preview a grant with `python scripts/set_role.py --project PROJECT_ID --uid USER_UID --role viewer`. Verify the target Firebase UID and project. Append `--apply` to write and verify the claim. The tool preserves unrelated claims. Assign `requester` to remove the elevated role. Serialize administrative changes to a given user. Refresh the user's ID token by signing in again. Existing tokens can keep prior access until refreshed or expired.
3. Provision monitoring and helpdesk roles before switching clients. Existing accounts without claims will see their own ticket page. Test the rules, frontend and fetcher together in staging. Coordinate the cutover because old clients use incompatible writes and unscoped ticket queries.
4. Confirm that an owner sees only their tickets, simultaneous helpdesk replies survive, stale edits are rejected, and an archived asset stays hidden after a new sample. Keep the previous rules and application bundle available for a coordinated rollback.

Legacy ticket comments with numeric keys are still displayed. New replies have unique keys, author UIDs and server times. Ticket text and status have separate revisions. Existing assets without revisions start at zero. Archiving retains metadata and telemetry and reserves the ID. There is no restore screen yet. Use a trusted administrative recovery process for accidental archives.

## 📊 Monitoring Features

### System Metrics
- **CPU Monitoring**: Per-core usage, temperature, load averages
- **Memory Tracking**: Physical and virtual memory usage
- **Disk Analytics**: Storage usage, IOPS, SMART status
- **Network Monitoring**: Bandwidth, connections, DNS performance

### Real-time Data
- **Live Updates**: 30-second refresh intervals
- **Historical Data**: Firebase-based data persistence
- **Alert System**: Threshold-based notifications
- **Performance Trends**: Long-term metric analysis

### Security Features
- **Authentication**: Firebase-based user authentication
- **Authorization**: Role-based access control
- **Audit Logging**: System access and change tracking
- **Security Scanning**: Automated security diagnostics

## 🎨 UI/UX Features

### Modern Interface
- **Responsive Design**: Works on desktop and mobile devices
- **Dark/Light Themes**: Customizable appearance
- **Interactive Charts**: Real-time data visualization
- **Smooth Animations**: Lottie animations and transitions

### User Experience
- **Intuitive Navigation**: Sidebar and tab-based navigation
- **Search Functionality**: Global search across all data
- **Quick Actions**: One-click access to common tasks
- **Status Indicators**: Visual health status for all systems

## Current limits

The Firebase view covers only the latest 100 records across servers. The API view lists all registered servers, reports missing samples and provides up to 24 hours of chart history for the selected server. Several status panels still use illustrative data. The automation screens store task records and schedules without a background executor. Verify actual collectors and access policies before production use.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📝 License

This project is licensed under the MIT License - see the LICENSE file for details.

## 🆘 Support

For support and questions:
- Create an issue in the repository
- Contact the development team
- Check the documentation in the `/docs` folder

## 🔄 Version History

- **v1.0.0**: Initial release with core monitoring features
- Real-time system monitoring
- Dashboard and analytics
- IT management tools
- Security diagnostics

---

**Note**: This application is designed for Windows systems and requires appropriate permissions for system monitoring. Ensure you have the necessary administrative privileges for full functionality.
