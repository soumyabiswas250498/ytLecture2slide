# ytLecture2slide

A self-hosted workspace for discovering educational lectures, acquiring authorized videos through
its Chrome extension, and creating timestamped screenshot PDFs locally. Channels and keywords are
configurable across examinations. No LLM, OCR or paid AI API is used.

Phase 9.5 integrates the stream pipeline into the dashboard and extension popup. The deployment
URL is **http://127.0.0.1:8080**. See [Phase 9.5 results and manual steps](docs/PHASE9_5_REPORT.md).
Live Chrome acquisition reliability remains a separate acceptance requirement. Earlier phase
reports record historical behavior; the workflow below describes the current application.

## Workflow

1. Manage channels in Channels, including UTF-8 CSV import/export. Discover Videos runs manually.
   Keywords and exclusions are configurable. Excluded videos stay visible with processing disabled.
2. Sign in under **Settings → Connected Extensions** using the configured administrator token.
   The dashboard uses an HttpOnly session cookie; it never persists that secret in localStorage.
3. Reload the existing unpacked **extension/dist** build in regular Chrome. Preserve the existing
   installation and pairing. Save the backend URL, Connect to Backend and approve in Settings only
   if the installation is not already connected. Compose uses `http://127.0.0.1:8080` for both.
4. Queue an individual video, selected videos or all eligible filtered videos in Videos. Backend
   transactions skip excluded videos, unfinished duplicates and existing PDFs. Explicit confirmed
   Recapture creates a separate job and preserves previous screenshots/PDFs.
5. Select download workers in the popup and click **Start workers**. The preference survives popup
   reopening, extension reload and Chrome restart. Actual assignments respect backend capacity.
   **Stop workers** prevents new assignments while current downloads/uploads finish safely.
6. Monitor download/upload bytes, known percentages/speed/ETA, validation, native extraction and
   PDF generation in Processing Jobs. Download workers and backend processing appear separately.
   Unknown measurements show a dash or indeterminate progress. Pause, Resume, Cancel and bounded
   Retry act on the existing backend lifecycle. Resolve access problems before resuming.
7. View screenshots using first/previous/next/last, arrow/Home/End keys or a frame number. Fit and
   native-resolution views preserve aspect ratio. One authenticated image loads at a time.
8. Preview/download PDFs, download selected historical/stream PDFs as ZIP, or regenerate a PDF
   from retained screenshots in Jobs or PDF Library. Deletion and cancellation require confirmation.
   Failed extraction/PDF retries reuse retained video/screenshots where available.

Durations and displayed time-of-day values use **HH:MM:SS**, with hours beyond 24 preserved for
durations. Dates remain where useful. Native FFprobe/FFmpeg validates the complete uploaded video,
extracts native JPEG quality 85 screenshots, and verifies the generated PDF before deleting the
temporary source. Failed/cancelled source videos are retained. Automatic screenshot deletion stays
disabled; Settings retains explicit verified Canvas screenshot cleanup. Stream screenshots are
measured and protected from that legacy cleanup action. Archived Canvas screenshots remain recoverable.

The existing POC acquisition strategy is preserved: one hidden iframe resolves a session, followed
by parallel video-only SABR downloads at native 480p/360p under backend authority. No unrelated
Chrome tabs are opened or closed by this stream path; iframe resources are released by acquisition
cleanup. Complete Blobs remain in the bounded 512 MiB logical budget until durable upload receipt.
Browser/offscreen restart or Clear Connection loses ephemeral Blobs; backend retry policy controls
any reacquisition. Clear Connection stops acquisition and preserves committed backend data.

Legacy Canvas code and job records remain available through **Processing Jobs → Legacy history**.
The PDF Library includes historical, Canvas and stream artifacts. Physical Canvas removal belongs
to Phase 9.7. Phase 9.6 has not begun.

## Setup

Requires Python 3.12, uv, Node.js 22.12+, npm and native `ffmpeg`/`ffprobe` for local development.
Docker installs native media tools. The stack is FastAPI/Pydantic, SQLAlchemy/SQLite/Alembic,
PyMuPDF, React/TypeScript/Vite, TanStack Query and existing Radix UI primitives.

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

Local dashboard: http://localhost:5173, proxied backend: http://127.0.0.1:8000, API schema:
http://127.0.0.1:8000/docs. Build the extension with `cd extension && npm ci && npm run build`,
then reload `extension/dist` from `chrome://extensions`. No browser operation is required to build.
The allowed backend origin is configured at extension build time with `CAPTURE_BACKEND_ORIGIN`
(and `CAPTURE_DASHBOARD_ORIGIN` if different). HTTPS and loopback HTTP are supported.

Set `CAPTURE_ENABLED=true` and a private random `CAPTURE_ADMIN_TOKEN` of at least 32 characters
in the backend environment. Installation pairing tokens remain separate from administrator login.
Backend restart expires dashboard sessions; sign in again. Existing extension pairing is durable.

## Configuration and capacity

Root `.env` supplies defaults; process environment takes precedence. Only `VITE_*` settings enter
browser assets. Private credentials and configuration are never rewritten by deployment.

| Setting | Default and behavior |
| --- | --- |
| `APP_ENV`, `BACKEND_HOST`, `BACKEND_PORT` | `development`, `127.0.0.1`, `8000` |
| `STORAGE_DIR`, `DATABASE_PATH` | `./storage`, `<storage>/database/app.db` |
| `LOG_LEVEL`, `TIMEZONE` | `INFO`, `Asia/Kolkata` |
| `CORS_ORIGINS` | Explicit trusted origins; local Vite by default |
| `YOUTUBE_API_KEY`, `DEFAULT_SEARCH_KEYWORD` | Private metadata key; configurable `IDO` default |
| `DISCOVERY_LOOKBACK_DAYS`, `DISCOVERY_MIN_DURATION_SECONDS` | `7`, strictly greater than `1200` seconds |
| `DISCOVERY_MAX_RESULTS_PER_CHANNEL` | `50` |
| `DISCOVERY_QUOTA_LIMIT`, `DISCOVERY_SEARCH_QUOTA_LIMIT` | `10000`, `100`; independent daily buckets |
| `CAPTURE_ENABLED`, `CAPTURE_ADMIN_TOKEN` | `false`; required private administrator credential when enabled |
| `CAPTURE_CONCURRENT_LIMIT`, `CAPTURE_MAX_WORKERS` | Initial download capacity `1`; operator maximum `4` |
| `STREAM_PROCESSING_LIMIT` | Backend processing default **and hard GUI ceiling**, `1`, supported 1–4 |
| `CAPTURE_INTERVAL_SECONDS` | Default screenshot interval `60`; GUI range 1–3600 seconds |
| `STREAM_PROCESSING_TIMEOUT_SECONDS` | Per-stage native processing timeout `21600` seconds |
| `STREAM_FFMPEG_PATH`, `STREAM_FFPROBE_PATH` | Local executable overrides; `ffmpeg`, `ffprobe` |
| `STREAM_MAX_UPLOAD_BYTES` | Individual video limit `536870912` bytes |
| `STREAM_STORAGE_MAX_BYTES`, `STREAM_MIN_FREE_DISK_MB` | `10737418240` bytes, `500` MiB free-space floor |
| `STREAM_UPLOAD_IDLE_SECONDS`, `STREAM_PROGRESS_PERSIST_SECONDS` | `30`, `2` seconds |
| `CAPTURE_MAX_UPLOAD_BYTES`, `CAPTURE_MAX_PIXELS` | Legacy JPEG upload limit `8388608`, `3686400` pixels |
| `PDF_DIR`, `PDF_MIN_FREE_DISK_MB` | `<storage>/pdfs`, `500` MiB |
| `PDF_ZIP_MAX_FILES`, `PDF_ZIP_MAX_TOTAL_BYTES` | `100`, `2147483648` bytes |
| `PDF_GENERATION` | Typed standalone/historical PDF configuration; stream archives embed original JPEGs |
| `VITE_API_URL`, `BACKEND_PROXY_URL`, `FRONTEND_PORT` | `/api/v1`, `http://127.0.0.1:8000`, `8080` |

Settings persists independent download capacity, processing capacity and screenshot interval in
`app_settings.capture_dashboard_settings`. Download preferences override the environment default
within `CAPTURE_MAX_WORKERS`. Processing preferences override the default **within
STREAM_PROCESSING_LIMIT**; lowering the environment ceiling clamps the saved preference on startup.
Older saved settings without a processing preference retain the environment default. To allow a GUI
choice above one, explicitly raise the ceiling and recreate the backend. GUI changes affect future
assignments without interrupting existing work. Interval selection is frozen in newly queued stream
requests; explicit recapture retains the original timestamp schedule.

Settings shows temporary video, retained failed/cancelled source, screenshot and PDF storage usage.
Manual retention does not introduce a deletion scheduler. Back up the database, screenshots, PDFs
and `stream-videos` directory together. Verified source deletion occurs only after successful PDF
publication; receipt manifests remain auditable afterward.

## API contracts

Routes are under `/api/v1`; `/docs` describes validated request/response schemas. Errors use
`{"error":{"code":"...","message":"..."}}`. Existing routes remain compatible.

- Channels CRUD/import/export, videos/search/summary, discovery and exclusion settings remain.
  `*` channel keywords enable uploads-playlist discovery; ordinary keywords preserve search semantics.
- `stream/dashboard/queue` (POST): existing `{videos:[{video_db_id}|source specification], regenerate}`
  input; returns created stream jobs and skipped reasons. Successful queueing starts acquisition queue.
- `stream/dashboard/jobs` (GET): paginated search/status/order and repeated `video_ids` latest-job
  lookup, including older stream jobs linked by YouTube identity. Adds eligibility and sampled elapsed,
  retry countdown and retry capability. No media hashing occurs during progress polling.
- `stream/dashboard/overview` (GET): batched workers/assignments, processing jobs/capacity, pending
  uploaded count, acquisition capacity and queue flag.
- Existing `stream/jobs`, `stream/jobs/{id}/{pause|resume|cancel|retry}`, `stream/controls` and
  `stream/queue` provide lifecycle controls. Worker routes preserve registration, leases, generations,
  instructions, reports and authenticated raw-video upload.
- Existing `capture/admin/settings` (GET/PUT) adds `processing_jobs`, `processing_max` and
  `acquisition_max`; old clients remain compatible. Processing payloads add format and stage durations.
- Existing `capture/jobs/{id}/screenshots`, individual JPEG, PDF preview/download/regeneration and
  deletion routes support stream and Canvas artifacts. `pdfs` remains the unified paginated library;
  `pdfs/download-zip` accepts historical video IDs and capture/stream job IDs.
- Administrator sessions or administrator Bearer authentication protect management. Cookie mutations
  require `X-CSRF-Protection: 1` plus existing origin checks. Installation Bearer credentials authorize
  worker routes. The dashboard stops protected polling on expired sessions.

The optional `python3 scripts/stream_control.py --help` operator CLI remains compatible. Normal
queueing, monitoring and supported controls now use the dashboard without CLI commands.

## Docker and verification

```sh
docker compose config --quiet
docker compose up --build --wait
```

Compose exposes only the loopback frontend at http://127.0.0.1:8080; both services run as non-root.
The existing `application-data` volume retains all database/media/pairing state. Verified SQLite
backups precede schema migrations; this phase requires no migration. Never remove that volume to
update the application. HTTPS/access control remains the remote deployment operator's responsibility.

```sh
cd backend
uv run pytest -q
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run alembic check
```

Run `npm test`, `npm run lint`, `npm run format:check`, `npm run typecheck` and `npm run build`
in frontend and extension. Run `npm run test:e2e` in frontend for an isolated database and bundled
Playwright browser. E2E fixture workers run serially to avoid competing over the shared fixture queue.
For Docker E2E, use a separate Compose project/volume, test-only credentials, seed
`backend/scripts/seed_dashboard_verification.py --allow-test-data`, and set `E2E_BASE_URL` to its URL.
Never run mutable fixture suites against the production application-data volume. Actual results,
data preservation evidence, extension reload steps and remaining limits are in
[docs/PHASE9_5_REPORT.md](docs/PHASE9_5_REPORT.md).


## Download transport diagnostics and QUIC comparison

The extension now correlates media request failures with the active acquisition attempt. Copy Full
Logs records whether failure happened while starting the stream, reading its body (including after
HTTP 200), or validating media, together with received bytes, the latest request's HTTP status and
an available Chrome network-error description. Unknown errors remain unknown; browser error text
is diagnostic only and never changes backend retry policy. Signed URLs and raw upstream messages
are not copied into diagnostic output.

Per-chunk logging is replaced by aggregate byte/chunk/retention snapshots at most once per second
per assignment, plus a terminal snapshot. HTTP failures and lifecycle events are still recorded.
Video requests start immediately without waiting for background tracking acknowledgments.
Backend progress and failure reports continue through existing controller polling; tracking does
not gate network dispatch. Valid session captures refresh until watch metadata is ready.
Safe SABR error names/codes appear in diagnostic logs and worker explanations; URLs, tokens and
raw upstream messages stay hidden. Resolution selection remains limited to 480p/360p.
See [POC alignment results](docs/POC_ALIGNMENT_REPORT.md).
Incomplete downloads restart from zero under existing bounded backend retries; retained complete
Blobs remain reusable for upload retry. The SDK retries a failed segment at most twice within
the current acquisition, using its existing exponential backoff. Backend whole-download retry
budgets, leases and pause/cancel remain authoritative; the 12-second first-byte and 25-second
media-stall limits still apply. SDK and acquisition abort signals both cancel network requests.
See [POC recovery comparison and validation](docs/POC_RECOVERY_REPORT.md).

For the reported `ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS`, the approved comparison is manual:

1. Keep capacity/selection at one. Pause the acquisition queue and the affected job. Allow any
   complete Chrome-held videos to finish uploading before browser shutdown; pausing alone does
   not make those Blobs durable. Preserve the existing extension installation and pairing.
2. Fully quit Google Chrome yourself, then launch the same profile from Terminal:
   `open -a "Google Chrome" --args --disable-quic`.
3. Verify `--disable-quic` in `chrome://version`, and reload the existing unpacked `extension/dist`
   entry in `chrome://extensions`. Do not remove the extension or Clear Connection.
4. Resume the test job/queue through the dashboard and Start workers. If its retry budget is
   exhausted, use confirmed Recapture rather than resetting its budget. In offscreen DevTools,
   inspect the Network Protocol column for non-QUIC media transport (for example h2).
5. Require complete download, verified upload and a completed PDF for the affected authorized
   lecture. Passing its earlier 25.6% failure point alone is not sufficient. If it still fails,
   export the new bounded logs; network/CDN investigation remains necessary.
6. To restore normal browser behaviour, fully quit and launch Chrome normally without the switch.
   The application does not change browser flags, policies or transport configuration.

The extension build and automated checks are complete; live QUIC-disabled resolution remains
unverified until the user performs this comparison. See [the follow-up report](docs/QUIC_DOWNLOAD_REPORT.md).
