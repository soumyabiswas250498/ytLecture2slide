# ytLecture2slide

Phase 9.4 automatically validates uploaded videos with native FFprobe/FFmpeg, extracts interval
screenshots and publishes verified PDFs to the existing library. Backend processing capacity defaults
to one independently of extension download slots. Interrupted work reuses verified screenshots;
source videos are removed only after durable, verified PDF completion. Legacy Canvas stays available.
See [implementation, verification and manual testing](docs/PHASE9_4_REPORT.md).

A self-hosted workspace for discovering educational YouTube lectures, capturing authorized
frames with a regular Chrome extension, and producing timestamped image PDFs locally.
Channels and search keywords are configurable for different examinations.

Manual-testing bug fixes (2026-11-30) are deployed at **http://127.0.0.1:8080**.
Metadata overflow, chat closing, explicit connection states, persistent worker selection and
shared action icons have regression coverage. Bounded paused-frame recovery and terminal tab
cleanup are implemented, but fresh background startup and missing-marker cleanup remain open.
Workers are stopped at a safe checkpoint; capacity stays **1**. See
[the bug-fix report](docs/MANUAL_TESTING_BUGFIX_REPORT.md) before restarting workers.

Phase 8.2F adds verified manual screenshot retention, original-JPEG recovery from PDFs,
playlist discovery for explicitly unfiltered channels, and backend/resource hardening.
Automated verification and measurements are in [the phase report](docs/PHASE8_2F_REPORT.md).
Installation, pairing, daily operation, retention, backup and troubleshooting procedures are
in [the operations guide](docs/OPERATIONS.md). Manual Chrome acceptance is explicitly deferred;
use [the user-assisted checklist](docs/MANUAL_ACCEPTANCE_CHECKLIST.md). Capacity remains **1**,
automatic deletion is disabled, and Phase 8.2D is not fully accepted.

Phase 8.2E integrates backend-controlled captures into the dashboard. Videos supports selection,
individual/bulk queueing and job controls; Processing Jobs monitors the queue and worker slots;
the screenshot viewer loads one native image at a time; PDF Library combines historical and
capture PDFs. See [the Phase 8.2E report](docs/PHASE8_2E_REPORT.md) for checks and pending live
Chrome acceptance. Historical phase reports are evidence, not current operating instructions.

Phase 8.2D adds a native blue **Lecture Capture** worker group, decoded initialization at zero
(or the first missing timestamp on resume), and tab closure after backend screenshot completion,
before PDF generation. Paused/intervention tabs remain available. Reload the existing extension
build to grant the additional `tabGroups` permission; pairing is preserved.

The suspect lecture has a separate verified 45-page recapture; all 19 suspect timestamps
match fresh foreground frames exactly. Phase 8.2D acceptance remains incomplete: background
rendering/startup failures persist. Bounded 1/2/4-worker observations captured 17/15/7 of 251
frames each, with no completed lectures/PDFs; they do not establish benchmark speedup.
The user requested a safe checkpoint: workers stopped, no queued/active jobs, concurrency 1,
and all media preserved. See [checkpoint and pending work](docs/PHASE8_2D_STABILIZATION_REPORT.md).

## Which URL to use

For Docker, use **http://127.0.0.1:8080** for both the dashboard and the extension's
**Backend URL**. They address the same application through its frontend proxy. Temporary
verification stacks are stopped after testing; they are not another backend to pair with.
If the popup says **Backend connected**, pairing is already complete. Queue lectures in
Videos, then click **Start workers** in the extension. The administrator token requested by
Settings authenticates the dashboard administrator; it is not an extension pairing key.

## Workflow

1. Manage channels or import a UTF-8 CSV in Channels, then run manual Discover Videos.
   Exclusion rules remain in Settings; excluded videos remain visible.
2. Sign in once under **Settings → Connected Extensions** using the configured administrator
   token. The server issues an HttpOnly session cookie; no administrator secret is persisted
   in localStorage or embedded in frontend builds.
3. In regular Chrome, enter the backend URL and click **Save URL**, then **Connect to Backend**
   and approve its request in Settings.
   Existing paired installations remain valid until revoked.
4. Select authorized lectures in Videos and queue selected rows or all eligible filtered videos.
   Duplicate unfinished jobs and videos with valid PDFs are skipped by the backend.
   Use confirmed **Recapture selected**, or **Recapture lecture** on a terminal Processing
   Jobs row, to create separate new captures while preserving original artifacts. Job-row
   recapture preserves its saved timestamps, including lectures absent from Videos metadata.
5. Start workers from the existing extension popup. Each worker mutes playback and requests
   480p, falling back to native 360p. The backend supplies the timestamp schedule; Canvas
   captures JPEG quality 85 without upscaling. Worker tabs open inactive in one collapsible blue
   Lecture Capture group. New jobs initialize at zero; resumes seek directly to missing frames.
   Acknowledged screenshot completion closes the tab while PDFs generate separately. Paused
   and intervention tabs stay accessible. Live unattended reliability remains an acceptance
   item; deployment capacity defaults to 1 and can be configured up to 4.
6. Monitor Processing Jobs; pause, resume, cancel or retry there or in Videos. Resolve access
   issues in Chrome before explicitly resuming. Preview chronological screenshots, navigate
   with arrow keys, enlarge native images and retry missing timestamps.
7. PDFs generate automatically and appear in the unified PDF Library. Preview, download,
   select mixed historical/capture PDFs for ZIP, regenerate from saved screenshots, or explicitly
   delete a PDF with confirmation. Cancelling regeneration preserves an earlier PDF.

The backend owns jobs, leases, retries, recovery and PDF publication. Startup failures persist
a bounded retry count and exponential-backoff deadline; delayed jobs do not block other
assignments. Explicit resume/retry of failed work resets the startup budget. Extension
preparation performs one attempt per assignment, without its own retry scheduler. The extension stores
installation authentication and small worker state, not an image queue. Images are not
cropped, deduplicated, enhanced, reconstructed, OCRed or sent to AI services.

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

## Extension installation and pairing

Set `CAPTURE_ENABLED=true` and a random `CAPTURE_ADMIN_TOKEN` value (at least 32 characters) in
the backend environment, then restart it. Keep `CAPTURE_ADMIN_TOKEN` private. Build:

```sh
cd extension
npm ci
npm run build
```

Load `extension/dist` unpacked from `chrome://extensions` in regular Chrome. The default
backend is `http://127.0.0.1:8000`. For deployment, set `CAPTURE_BACKEND_ORIGIN` (and optionally
`CAPTURE_DASHBOARD_ORIGIN` if different) while building to the backend's HTTPS origin (or
`http://127.0.0.1:8080` when using local Compose). Only HTTPS and loopback HTTP origins are
accepted. Host permissions and connection policy follow the extension build configuration.

Save the backend URL, then click **Connect to Backend** in the extension popup: the extension creates a 5-minute
temporary pairing request with a private verification secret, opens **Settings → Connected
Extensions** in the dashboard, and polls until an authenticated administrator approves the
request. On approval, the backend issues an installation-owned Bearer token (storing only its
SHA-256 hash) and persists the connection across Chrome and backend restarts until revoked.

Reload the existing extension after rebuilding; retain the installation/profile and its
connection. Do not clear its authentication to resolve a processing error. The popup can
set a permitted backend URL; use an isolated test installation for another backend so the
original pairing remains untouched. No offscreen document, IndexedDB outbox or alarms
watchdog is used.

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
| `DISCOVERY_MAX_RESULTS_PER_CHANNEL` | `50` search/playlist results per page (API maximum 50) |
| `DISCOVERY_QUOTA_LIMIT`, `DISCOVERY_SEARCH_QUOTA_LIMIT` | `10000`, `100`; separate daily quota budgets |
| `PDF_DIR`, `PDF_MIN_FREE_DISK_MB` | `<storage>/pdfs`, `500` for ZIP bundling |
| `PDF_ZIP_MAX_FILES`, `PDF_ZIP_MAX_TOTAL_BYTES` | `100`, `2147483648` |
| `PDF_GENERATION` | Typed standalone PDF options; historical persisted compression settings remain available |
| `CAPTURE_ENABLED`, `CAPTURE_ADMIN_TOKEN` | `false`; 32+ char admin token required when enabled |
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
- `GET pipeline/runs`, `GET pipeline/runs/{id}`: preserved historical API records; no legacy dashboard executor.
- `GET pdfs`, `GET pdfs/{id}`, `GET pdfs/{id}/preview`, `GET pdfs/{id}/download`,
  `POST pdfs/download-zip`, `DELETE pdfs/{id}`: unified listing, historical files and explicit deletion.
  ZIP bodies accept `video_ids` and `capture_job_ids`. With capture enabled, library operations
  require the same administrator session as capture management.
  `GET/DELETE videos/{id}/pdf` remain for historical metadata/deletion compatibility.
- `capture/*`: backend-controlled capture orchestration:
  - Public/Pairing: `GET capture/health`, `POST capture/pairing/requests`,
    `POST capture/pairing/requests/{id}/poll` (rate-limited, 5-minute TTL, secret-verified).
  - Admin-authenticated (`CAPTURE_ADMIN_TOKEN` Bearer or `HttpOnly` admin session cookie +
    origin/CSRF checks): `GET/POST/DELETE capture/admin/session`, `GET capture/admin/extensions`,
    `POST capture/admin/pairing/requests/{id}/approve|reject`,
    `POST capture/admin/extensions/{id}/revoke`, `POST/GET capture/jobs`,
    `GET capture/jobs/{uuid}`, `pause`, `resume`, `cancel`, `retry-frames`, `pdf` (POST/GET),
    `metrics`, and `GET capture/admin/workers`.
  - Storage management: `GET capture/admin/storage`, `PUT capture/admin/storage/policy`,
    `POST capture/admin/storage/cleanup?dry_run=true|false` (default true); same administrator/CSRF
    checks. Default retention is 30 days; incomplete jobs and historical media are protected.
  - Dashboard additions: `GET capture/dashboard`, `GET capture/dashboard/jobs` (paged search,
    status, creation order and repeated `video_ids` filters), `GET capture/jobs/{id}/screenshots`
    (paged metadata), `GET capture/jobs/{id}/screenshots/{timestamp}` (JPEG),
    `DELETE capture/jobs/{id}/pdf`, and `GET/PUT capture/admin/settings`.
    Capture PDF GET accepts `preview=true` for inline viewing.
  - Cookie-authenticated mutations require `X-CSRF-Protection: 1`; the shared dashboard client
    supplies it. Cross-site administrative requests are rejected. Sessions expire on backend
    restart; sign in again through Settings. Installation tokens remain independently durable.
  - Worker-authenticated (installation Bearer token): `workers/register`, `workers`,
    `workers/{id}/claim`, `heartbeat`, `instructions`, `screenshots`, `failures`, `complete`.

Download actions, extraction/slide/crop routes, scheduling/settings, pipeline execution,
intermediate cleanup routes and slide-based PDF generation/retry/cancel are removed.
Screenshot-derived PDF generation remains through the existing capture API and independent
`PyMuPdfGenerator` Python interface. Historical PDF references to slide generations remain intact.

Capture settings in the GUI persist concurrent video capacity (1–4, within the server worker
limit) and screenshot interval (1–3600 seconds). Capacity affects new assignments; intervals
apply only to newly queued jobs. Increasing capacity requires starting enough extension slots.
Playback quality, JPEG quality, mute behavior and single PDF concurrency remain fixed defaults.

## Docker

```sh
docker compose config --quiet
docker compose up --build --wait
```

Open http://localhost:8080. The private backend is proxied by Nginx; only the frontend is
published on loopback. Both containers run without root and have health checks.
`application-data` persists database, PDFs, captures, logs and historical media under `/data`.
Stop with `docker compose down`; preserve the volume. Never use volume deletion to clean media.
Backend images no longer install FFmpeg, Deno, OpenCV, yt-dlp, EJS or a scheduler.
For remote access configure HTTPS and trusted access control; pairing alone does not secure
the remaining channel/discovery metadata API. Nginx permits 8 MiB capture uploads by default; align its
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


Storage cleanup is explicit under Settings → Screenshot storage. Preview recovers one original
JPEG, regeneration restores all originals, and PDF deletion restores archived sources first.
Back up the database and PDFs together. A channel keyword of `*` enables incremental uploads
playlist discovery; ordinary keywords retain YouTube search semantics and live/upcoming deferral.
See the operations guide for scope, quota accounting and retention details.

The popup shows the saved backend URL separately from authenticated connection status.
**Clear Connection** safely stops workers and clears local URL/pairing state without deleting
backend jobs or screenshots; it preserves the selected worker preference. Ownership errors
preserve retained tabs/configuration for review. Selected workers (1–4) persist independently
of pairing; actual slots respect backend capacity. Invalid/revoked credentials require approval
again after connection. See the bug-fix report for the current live startup limitation.

## Stream worker testing (Phase 9.3)

Integrated extension build: `cd extension && npm ci && npm run build`; load `extension/dist`
in Chrome 120+. Backend is available at `http://127.0.0.1:8080`. Existing dashboard approval/pairing
is reused. Backend controls queue, commands and capacity; popup provides connection/status only.
Use `python3 scripts/stream_control.py --help` for authenticated job/queue controls.
Complete native MP4/WebM Blobs share the existing 512 MiB logical budget with active downloads.
After backend authorization, the original Blob uploads directly; it stays retained until durable
receipt, then releases memory and the worker slot. Pause/Resume restarts the whole HTTP upload
from the retained Blob. No byte-level upload resumption is claimed. No PDF processing runs.
See [Phase 9.3 report and manual steps](docs/PHASE9_3_REPORT.md).
Live Chrome acceptance remains pending; standalone POC and legacy Canvas source are preserved.

The stream popup reuses the standalone POC's progress cards and Copy Logs panel. Watch-page
metadata uses the POC service-worker fetch path. Failed live acquisition remains under manual
verification; see the report's follow-up. Reload `extension/dist` after rebuilding.

Generic session timeouts now report frame/request/attestation timeout reasons, without assuming
an actual security challenge. Released assignments retain backend status in the popup. Resume
an `awaiting_user_action` job through the CLI after reloading a corrected build.

CLI create no longer requires `--authorized`: `python3 scripts/stream_control.py create VIDEO_ID "Title"`.
Administrator authentication remains separate. HTTP 409 with "Video already has an unfinished
stream job" means Resume the existing record (`control JOB_UUID resume`) or explicitly cancel it
before replacement; inspect records with `jobs`. The CLI now shows the backend conflict detail.

The current integrated download path restores the tested POC's single hidden-iframe resolver and
original framing/mute assets, followed by parallel SABR acquisition under backend capacity.
Detailed trace events persist in Chrome (5,000 events / approximately 2 MiB); **Copy Full Logs**
exports all retained history, including removed-event counts, while the popup shows its latest
200 events. **Clear Logs** clears diagnostics. Credentials, signed URLs and media bytes are redacted.
Reload `extension/dist` before retesting. One user-operated live acquisition/upload is now
verified; see the Phase 9.3 report follow-up.


Stream upload configuration: `STREAM_MAX_UPLOAD_BYTES` (536870912), `STREAM_STORAGE_MAX_BYTES`
(10737418240), `STREAM_MIN_FREE_DISK_MB` (500), `STREAM_UPLOAD_IDLE_SECONDS` (30).
Temporary uploads use `/data/stream-videos/temporary`; verified `.video` files and durable JSON
receipts use `/data/stream-videos` in Docker's existing application-data volume. Nothing in the
verified video directory is automatically deleted. Keep that directory with database backups.
Nginx streams `/api/v1/stream/` bodies without request buffering; backend settings enforce limits.
`python3 scripts/stream_control.py receipt JOB_UUID` rehashes the stored video and shows its receipt.
Reloading the extension loses ephemeral Blobs; the backend schedules any required reacquisition
within its existing retry budget. One live acquisition/upload is verified; broader manual control/recovery tests remain user-assisted.

### Phase 9.4: backend video processing

A durable stream upload automatically enters native FFprobe/FFmpeg validation, screenshot
extraction and the existing PDF generator/library. Install `ffmpeg` (including `ffprobe`) for local
backend development; Docker installs it. No Python dependencies were added.
`STREAM_PROCESSING_LIMIT=1` controls backend capacity independently of extension slots (1–4).
`STREAM_PROCESSING_TIMEOUT_SECONDS=21600` bounds each stage; binary paths can be overridden with
`STREAM_FFMPEG_PATH` / `STREAM_FFPROBE_PATH` locally. Extraction uses the existing dashboard screenshot
interval (default 60 seconds), native resolution, and JPEG quality 85. Existing committed frames are
verified and reused after interruption. Full decode validation can take time before extraction starts.

Use `python3 scripts/stream_control.py status JOB_UUID` for separate persisted processing metrics
and HH:MM:SS durations; `control JOB_UUID pause|resume|cancel|retry` controls the backend after upload.
`regenerate JOB_UUID` reuses screenshots, including after the temporary video has been cleaned.
PDF Library supports preview, download, screenshots, regeneration and deletion through the existing
capture routes. Videos are removed only after verified PDF publication and durable completion;
receipt manifests remain. Failed/cancelled videos remain available for investigation/retry.
Manual steps and actual verification results: [Phase 9.4 report](docs/PHASE9_4_REPORT.md).
