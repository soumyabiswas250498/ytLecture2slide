# ytLecture2slide

A self-hosted workspace for discovering educational YouTube lectures, capturing authorized
frames with a regular Chrome extension, and producing timestamped image PDFs locally.
Channels and search keywords are configurable for different examinations.

Phase 8.2C/8.2D stabilizes backend-controlled capture orchestration and simplifies the Chrome
extension into a lightweight 1–4 worker capture client: IndexedDB screenshot storage,
extension-side orchestration, and `/api/v1/capture-poc/*` are removed; management endpoints
are secured with `CAPTURE_ADMIN_TOKEN`, origin/CSRF checks, and pairing rate limiting; lossless
PDF generation runs asynchronously without blocking worker uploads/heartbeats; and up to 4
parallel Chrome worker tabs are supported. See [the Phase 8.2C report](docs/PHASE8_2C_REPORT.md)
and [the Phase 8.2D report](docs/PHASE8_2D_REPORT.md).
Older phase reports describe historical behavior and are not current operating instructions.

## Workflow

1. Manage channels or import a UTF-8 CSV in Channels.
2. Select Discover Videos to query the YouTube Data API manually. Configure title exclusion
   keywords in Settings; Videos retains metadata, filters and source links.
3. Open an authorized YouTube watch page in regular Chrome. Select 360p, 480p or 720p manually.
4. Pair the extension with the backend, confirm capture permission and start capture.
5. Canvas captures native-size JPEGs at quality 85 after paused seeks and frame/timestamp checks.
   Full mode uses 60-second intervals; single-frame and ten-random-timestamp modes remain available.
6. Pause, resume or cancel in the extension. Access/readiness failures require explicit human
   intervention. Pending uploads remain in IndexedDB and are retried before seeking more frames.
7. Use Generate & save PDF in the extension after capture completes. Capture PDFs remain in
   the authenticated capture API. The dashboard PDF Library continues to serve historical
   slide PDFs with preview, individual download and ZIP downloads.

Processing Jobs shows recorded legacy history read-only. Historical `running` statuses are
records, not live workers. Capture jobs remain in the paired extension; this phase does not
introduce a new dashboard capture architecture. Images are not deduplicated, cropped to a
smartboard, reconstructed, enhanced, OCRed or passed to an AI service.

## Setup

Requires Python 3.12, uv, Node.js 22.12+ and npm. Backend runtime: FastAPI/Pydantic,
SQLAlchemy/SQLite/Alembic, httpx/isodate for discovery, PyMuPDF for PDFs. Frontend:
React/TypeScript/Vite, Tailwind, TanStack Query, React Router and shared Radix UI primitives.

```sh
cp .env.example .env
cd backend
uv sync --frozen
uv run alembic upgrade head
uv run python -m app
```

In another terminal:

```sh
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The Vite proxy forwards `/api` to loopback port 8000.
The backend API documentation is at http://127.0.0.1:8000/docs.

## Extension installation and recovery

Set `CAPTURE_ENABLED=true` and distinct random `CAPTURE_PAIRING_KEY` and
`CAPTURE_ADMIN_TOKEN` values (at least 32 characters each) in the backend environment, then
restart it. Keep both credentials private. Build:

```sh
cd extension
npm ci
npm run build
```

Load `extension/dist` unpacked from `chrome://extensions` in regular Chrome. The default
backend is `http://127.0.0.1:8000`. For deployment, set `CAPTURE_BACKEND_ORIGIN` while building
to the backend's HTTPS origin (or `http://127.0.0.1:8080` when using local Compose).
Only HTTPS and loopback HTTP origins are accepted. Host permissions and connection policy
are restricted to that origin. Pair using the key input or a local key file. The backend
exchanges the bootstrap key for an installation-owned token; it stores only the token hash.

Reload the existing extension after rebuilding; keep the same installation/profile.
Do not uninstall it or clear its data while screenshots are pending. Existing IndexedDB
frames, including those tagged with historical experimental strategies, can still upload.
New and resumed captures use Canvas only. A pending job on Start prompts explicit Resume
or Cancel; it never resumes automatically. Cancelled pending images are preserved.
The offscreen document, alarms watchdog and extension orchestration remain until a later
phase supplies backend-controlled recovery. `activeTab`, `scripting`, `storage`, `offscreen`
and `alarms` remain necessary; `tabCapture` and visible-tab capture code are removed.

## Configuration

Root `.env` is loaded by backend and Vite; environment variables take precedence.
Relative backend paths resolve from the repository root. Only `VITE_*` values enter browser
assets. User `.env`, authentication material and historical storage are never rewritten by cleanup.
Retired environment keys are ignored and can be removed manually from private configuration.

| Settings | Purpose/default |
| --- | --- |
| `APP_ENV`, `BACKEND_HOST`, `BACKEND_PORT` | `development`, `127.0.0.1`, `8000` |
| `CORS_ORIGINS` | Explicit HTTP(S) origins as JSON; local Vite by default |
| `STORAGE_DIR`, `DATABASE_PATH` | `./storage`; database defaults to `<storage>/database/app.db` |
| `LOG_LEVEL`, `TIMEZONE` | `INFO`, `Asia/Kolkata`; validated logging/display configuration |
| `DEFAULT_SEARCH_KEYWORD`, `YOUTUBE_API_KEY` | `IDO` default keyword; optional private metadata API key |
| `DISCOVERY_LOOKBACK_DAYS`, `DISCOVERY_MIN_DURATION_SECONDS` | `7`, `1200`; strictly greater than duration threshold |
| `DISCOVERY_MAX_RESULTS_PER_CHANNEL` | `50` search results per page |
| `DISCOVERY_QUOTA_LIMIT`, `DISCOVERY_SEARCH_QUOTA_LIMIT` | `10000`, `100`; separate daily quota budgets |
| `PDF_DIR`, `PDF_MIN_FREE_DISK_MB` | `<storage>/pdfs`, `500` for ZIP bundling |
| `PDF_ZIP_MAX_FILES`, `PDF_ZIP_MAX_TOTAL_BYTES` | `100`, `2147483648` |
| `PDF_GENERATION` | Typed standalone PDF options; historical persisted compression settings remain available |
| `CAPTURE_ENABLED`, `CAPTURE_PAIRING_KEY`, `CAPTURE_ADMIN_TOKEN` | `false`; distinct 32+ char pairing key and admin token required when enabled |
| `CAPTURE_CONCURRENT_LIMIT`, `CAPTURE_MAX_WORKERS` | `1` (configurable `1–4` after live verification), `4` |
| `CAPTURE_MAX_UPLOAD_BYTES`, `CAPTURE_MAX_PIXELS` | `8388608`, `3686400` |
| `VITE_API_URL`, `BACKEND_PROXY_URL` | `/api/v1`, `http://127.0.0.1:8000` |
| `FRONTEND_PORT` | Compose loopback port `8080` |
| `CAPTURE_BACKEND_ORIGIN` | Extension build-time allowed backend origin |

Startup creates/write-tests only PDF, log and database directories. Capture storage is
created on demand under `<storage>/chrome-capture-poc`. JSON logs rotate under `<storage>/logs`.
Before an online migration changes an existing schema revision, SQLite's backup API writes
an integrity-checked, private, atomic backup under the database parent's `backups/` directory.
Backups are not automatically deleted. Stop application writers before deployment migrations.
Alembic revision history and historical tables remain; no destructive cleanup migration is added.

## API contracts

All routes are under `/api/v1`; `/docs` is the authoritative request/response schema.
Errors use `{"error":{"code":"...","message":"..."}}` without internal exception details.

- `GET health`, `GET ready`: liveness and database readiness.
- `channels`: CRUD, CSV `import`, `export`, `template`; existing contracts retained.
- `GET videos`, `GET videos/summary`, `GET videos/{id}`: discovery metadata, filters and
  pagination. Historical acquisition fields remain readable for compatibility; no acquisition executes.
- `POST discovery/run`, `POST discovery/channel/{id}`: manual metadata discovery.
- `GET/PUT settings/exclusion-keywords`: Unicode title rules and reevaluation.
- `GET/PUT settings/pdf`, `GET pdfs/config`: retained persisted PDF configuration contracts.
- `GET pipeline/runs`, `GET pipeline/runs/{id}`: recorded processing history only.
- `GET pdfs`, `GET pdfs/{id}`, `GET pdfs/{id}/preview`, `GET pdfs/{id}/download`,
  `POST pdfs/download-zip`, `DELETE pdfs/{id}`: historical library and explicit deletion.
  `GET/DELETE videos/{id}/pdf` remain for historical metadata/deletion compatibility.
- `capture/*`: backend-controlled capture orchestration:
  - Public/Bootstrap: `GET capture/health`, `POST capture/register` (rate-limited pairing key).
  - Admin-authenticated (`CAPTURE_ADMIN_TOKEN` + origin/CSRF checks): `POST/GET capture/jobs`,
    `GET capture/jobs/{uuid}`, `pause`, `resume`, `cancel`, `retry-frames`, `pdf` (POST/GET),
    `metrics`, and `GET capture/admin/workers`.
  - Worker-authenticated (installation Bearer token): `workers/register`, `workers`,
    `workers/{id}/claim`, `heartbeat`, `instructions`, `screenshots`, `failures`, `complete`.

Download actions, extraction/slide/crop routes, scheduling/settings, pipeline execution,
intermediate cleanup routes and slide-based PDF generation/retry/cancel are removed.
Screenshot-derived PDF generation remains through the existing capture API and independent
`PyMuPdfGenerator` Python interface. Historical PDF references to slide generations remain intact.

## Docker

```sh
docker compose config --quiet
docker compose up --build --wait
```

Open http://localhost:8080. The private backend is proxied by Nginx; only the frontend is
published on loopback. Both containers run without root and have health checks.
`application-data` persists database, PDFs, captures, logs and historical media under `/data`.
Stop using `docker compose down`; preserve the volume. Never use volume deletion to clean media.
Backend images no longer install FFmpeg, Deno, OpenCV, yt-dlp, EJS or a scheduler.
For remote access configure HTTPS and trusted access control; pairing alone does not secure
the unauthenticated dashboard API. Nginx permits 8 MiB capture uploads by default; align its
limit if changing the backend upload setting.

## Quality checks

```sh
cd backend
uv run pytest -q
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run alembic upgrade head
uv run alembic check
```

Run `npm test`, `npm run lint`, `npm run format:check`, `npm run typecheck` and
`npm run build` in both `frontend/` and `extension/`. Run `npm run test:e2e` in
`frontend/`; Playwright is retained exclusively for frontend testing. Use an isolated
`DATABASE_PATH`/`STORAGE_DIR` for verification. See the phase report for checks actually run.

Capture only content you are authorized to access and reproduce. Access restrictions,
ads and challenges require user intervention; no bypass is implemented. Canvas still
relies on browser playback readiness and YouTube's DOM. No complete educational-content
coverage or throughput guarantee is made.
