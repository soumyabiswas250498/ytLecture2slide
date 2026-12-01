# ytLecture2slide

A self-hosted workspace for discovering educational lectures, acquiring authorized videos through
its Chrome extension, and creating timestamped screenshot PDFs locally. Channels and keywords are
configurable across examinations. No LLM, OCR or paid AI API is used.

Phase 9.5A protects the dashboard, APIs and artifacts with administrator sessions. The deployment
URL is **http://127.0.0.1:8080**. See [Phase 9.5 results and manual steps](docs/PHASE9_5_REPORT.md).
Live Chrome acquisition reliability remains a separate acceptance requirement. Earlier phase
reports record historical behavior; the workflow below describes the current application.

Video thumbnails load directly from YouTube over HTTPS. The production Content Security Policy
allows images from `i.ytimg.com` and `img.youtube.com`; other external image hosts remain blocked.
After changing `frontend/nginx.conf`, rebuild the frontend with
`docker compose up -d --build --no-deps frontend` and reload the dashboard.

## Workflow

1. Open `/login` and enter the configured `CAPTURE_ADMIN_TOKEN`. The dashboard uses an
   HttpOnly, SameSite=Strict cookie; it never persists that secret in browser storage.
2. Manage channels in Channels, including UTF-8 CSV import/export. Discover Videos runs manually.
   Keywords and exclusions are configurable. Excluded videos stay visible with processing disabled.
3. Reload the existing unpacked **extension/dist** build in regular Chrome. Preserve the existing
   installation and pairing. Save the backend URL, Connect to Backend and approve in Settings only
   if the installation is not already connected. Compose uses `http://127.0.0.1:8080` for both.
4. Queue an individual video, selected videos or all eligible filtered videos in Videos. Backend
   transactions skip excluded videos, unfinished duplicates and existing PDFs. Explicit confirmed
   Recapture creates a separate job and preserves previous screenshots/PDFs.
5. Set **Maximum download workers** in **Dashboard → Settings** and click **Start workers** in
   the extension popup. The dashboard is the only worker-count control; saved extension counts
   no longer limit assignments. The popup shows the dashboard limit and active workers.
   **Stop workers** prevents new assignments while current downloads/uploads finish safely.
   The 760px-wide popup displays all four workers in a two-by-two grid without list scrolling.
   The top row contains the title, backend connection and worker Start/Stop status. Active-worker
   counts, dashboard limit and the settings hint appear in the footer.
   Long titles and errors stay readable; expanded settings/logs or unusually long content may
   increase the overall popup height. The popup shows worker activity first; Connection settings expand automatically during
   setup and collapse after connection. Diagnostics are expandable; the popup has no About or notices section.
   Worker status uses green for running, red for stopped, amber for transitions and gray when
   disconnected; the text label remains visible.
6. Monitor download/upload bytes, known percentages/speed/ETA, validation, native extraction and
   PDF generation in Processing Jobs. Download workers and backend processing appear separately.
   Unknown measurements show a dash or indeterminate progress. Pause, Resume, Cancel and bounded
   Retry act on the existing backend lifecycle. Resolve access problems before resuming.
7. In Videos, YouTube and metadata controls sit beside the thumbnail; logs sit beside processing
   status. The PDF column groups screenshot, preview, download and applicable regeneration controls;
   Video titles use a compact 240px column with ellipsis and a full-title tooltip; Processing
   uses 336px of centered content width with Speed/Elapsed/ETA on one line. PDF headings and controls are centered; columns share equal horizontal padding.
   Actions contains only state-appropriate processing controls. Historical PDFs without a capture job
   retain preview/download access; screenshot regeneration requires retained capture data.
   View screenshots using first/previous/next/last, arrow/Home/End keys or a frame number. Fit and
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
cleanup. Video chunks are written sequentially to temporary OPFS files, sharing a **1 GiB
(1,073,741,824 bytes) staging budget** across active downloads and completed videos. The extension
holds one write at a time per worker and uploads the closed file directly; this counter measures
browser staging storage, not RAM. Browser/SDK/OS buffering remains additional.
Verified files survive same-session upload retries and pause/resume. They are deleted after backend
receipt, cancellation, terminal failure or Clear Connection. A new offscreen session deletes old
staging before accepting work; a service-worker wake preserves a live offscreen session. There is
no cross-session video recovery or byte-level resume. Storage failures are explicit, with no RAM
fallback. Pairing/preferences and committed backend media remain intact.
See [OPFS implementation results](docs/OPFS_STAGING_REPORT.md) and the
[user-operated memory acceptance procedure](docs/OPFS_MEMORY_ACCEPTANCE.md).

Phase 9.7 removes Canvas acquisition and worker tabs. **Processing Jobs → Legacy history**
retains existing records, screenshot/PDF access and PDF regeneration. Confirmed recapture creates
an independent stream job with the saved timestamps. Historical jobs cannot resume Canvas capture;
cancel an unfinished historical job before queueing its replacement. No database/media reset or
migration is needed. See [cleanup, validation and manual acceptance](docs/PHASE9_7_REPORT.md).
The standalone `stream-download-poc/` remains a reference outside production build contexts.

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

Local dashboard: http://localhost:5173, proxied backend: http://127.0.0.1:8000.
Swagger, ReDoc and the public API schema are disabled; see the
[endpoint authorization inventory](docs/ENDPOINT_AUTHORIZATION.md). Build the extension with `cd extension && npm ci && npm run build`,
then reload `extension/dist` from `chrome://extensions`. No browser operation is required to build.
The allowed backend origin is configured at extension build time with `CAPTURE_BACKEND_ORIGIN`
(and `CAPTURE_DASHBOARD_ORIGIN` if different). HTTPS and loopback HTTP are supported.

Set `CAPTURE_ENABLED=true` and a private random `CAPTURE_ADMIN_TOKEN` of at least 32 characters
in the backend environment. Installation pairing tokens remain separate from administrator login.
Sessions persist across backend restarts, default to seven days, and expire on logout or
administrator-secret change. Existing extension pairing stays independent and durable.

## Discovery and title filtering settings

In **Settings → Discover Videos**, set **Look back (days)** to a whole number from 1 to 30.
The saved database preference overrides `DISCOVERY_LOOKBACK_DAYS` for subsequent manual discovery
runs, for both all channels and an individual channel. Until saved, the environment default applies
(`7` days by default). Changing the window does not remove already saved videos.

**Include Keywords** and **Exclude Keywords** accept English/Bengali words and phrases, with
case-insensitive, Unicode-aware whole-word matching against video **titles only**. Any include
keyword can match; an empty include list leaves titles unrestricted. Exclusion always wins.
For example, include `IDO` and exclude `Math`: `IDO History` is eligible, `IDO Math` is excluded,
and `Clerkship History` is excluded even if its description advertises an IDO course.
Saving either list immediately reassesses existing videos. Nonmatching videos remain listed as
excluded with processing disabled; their records, processing history and PDFs are preserved.
Already running work is not cancelled by a rule change.

Channel search keywords still control the YouTube query (`*` uses uploads). Include keywords are
an additional local eligibility rule; they do not broaden YouTube search. Use the Videos eligibility
filter to display only eligible results. All new preferences persist in the existing `app_settings`
table; no database schema migration or new environment variable is required.

Administrator-only API additions (same authentication/CSRF policy as other settings):

- `GET/PUT /api/v1/settings/inclusion-keywords`: PUT `{ "keywords": ["IDO"] }`;
  response includes keywords, suggestions, update time, reassessed count and eligible/excluded counts,
  matching the existing exclusion settings response. Maximum 200 keywords, 120 characters each;
  empty or duplicate keywords return HTTP 422.
- `GET/PUT /api/v1/settings/discovery`: `{ "lookback_days": 3 }`; values outside integer 1–30 return
  HTTP 422. Both responses contain the effective saved value (or environment default on GET).

## Authentication and trusted LAN deployment

Every workspace API and media endpoint requires authentication, including historical Canvas APIs.
CLI tools retain administrator Bearer authentication; installation Bearers have worker-only access.
Login works even when capture processing is disabled. Production requires `CAPTURE_ADMIN_TOKEN`.
Cookie mutations require `X-CSRF-Protection: 1` and an accepted origin; the frontend supplies both.

`CAPTURE_ADMIN_SESSION_TTL_SECONDS` defaults to `604800`. Set `TRUSTED_HOSTS` to exact server
hostnames/IPs without ports. Compose publishes only Nginx, defaults to loopback, leaves FastAPI
unpublished and uses the existing private Docker network. Keep `CORS_ORIGINS=[]` for same-origin
Compose access. Local development retains explicitly configured Vite origins.

For trusted LAN HTTP, explicitly set `AUTH_ALLOW_LAN_HTTP=true`, add the private server IP to
`TRUSTED_HOSTS`, and set `FRONTEND_BIND_ADDRESS` to that LAN interface. **Plain HTTP does not
protect the administrator secret, session cookie or installation credentials against LAN traffic
interception.** Do not expose this deployment through public forwarding or tunnels.
For a LAN HTTP extension build, set `CAPTURE_ALLOW_LAN_HTTP=true` and
`CAPTURE_BACKEND_ORIGIN=http://<private-IPv4>:<port>` when running `npm run build`; only private
IPv4 ranges are permitted with this opt-in. Reload the existing unpacked extension, preserving
its storage and pairing. Saving a backend URL requests permission for that exact host; backend
requests use the configured origin and port, omit cookies and reject redirects.

HTTPS can terminate at the frontend Nginx: mount a trusted certificate and key read-only, add
`listen 8443 ssl`, `ssl_certificate` and `ssl_certificate_key` to its server configuration, and
replace the published mapping with the frontend TLS listener. Retain internal HTTP 8080 for
container health checks. Keep `AUTH_ALLOW_LAN_HTTP=false`, configure the hostname in
`TRUSTED_HOSTS`, and build/configure the extension for the HTTPS origin. The proxy supplies the
scheme; FastAPI trusts forwarding headers only because its Docker service has no published port.
HTTPS requests receive Secure cookies. Certificate provisioning and browser trust are manual.

See [security report and manual checks](docs/PHASE9_5A_SECURITY_REPORT.md).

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
| `STREAM_MAX_UPLOAD_BYTES` | Individual video limit `1073741824` bytes (1 GiB) |
| `STREAM_STORAGE_MAX_BYTES`, `STREAM_MIN_FREE_DISK_MB` | `10737418240` bytes, `500` MiB free-space floor |
| `STREAM_UPLOAD_IDLE_SECONDS`, `STREAM_PROGRESS_PERSIST_SECONDS` | `30`, `2` seconds |
| `CAPTURE_MAX_PIXELS` | Native extracted JPEG validation limit: `3686400` pixels |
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

Routes are under `/api/v1`; public schema/docs routes are disabled. See
[endpoint authorization](docs/ENDPOINT_AUTHORIZATION.md) and the contracts below. Errors use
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
backups precede schema migrations. Phase 9.5 corrections add execution-history and worker-availability tables; existing data remains intact. Never remove that volume to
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
OPFS files remain reusable for same-session upload retry. The SDK retries a failed segment at most twice within
the current acquisition, using its existing exponential backoff. Backend whole-download retry
budgets, leases and pause/cancel remain authoritative; the 12-second first-byte and 25-second
media-stall limits still apply. SDK and acquisition abort signals both cancel network requests.
See [POC recovery comparison and validation](docs/POC_RECOVERY_REPORT.md).

For the reported `ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS`, the approved comparison is manual:

1. Keep capacity/selection at one. Pause the acquisition queue and the affected job. Allow any
   complete Chrome-held videos to finish uploading before browser shutdown; pausing alone does
   not preserve those videos across a new offscreen session. Preserve the existing extension installation and pairing.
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


### Phase 9.5 manual-testing corrections

Stream job rows in Videos and Processing Jobs offer **View Logs**, with persistent paginated history
across retries/recaptures and **Copy Logs**. Earlier events are not backfilled. Only relevant active
errors and current-stage metrics appear. The popup uses one observed Start/Stop control with safe
drain, persistent worker selection and backend/effective capacity explanation. Paired controllers
keep availability heartbeats while stopped; dashboard waiting reasons distinguish stopped workers,
disconnection, capacity, queue pause and retry/recovery. Availability expires under the configured
capture lease timeout. Reload the existing unpacked extension after updating.

API additions: administrator `GET stream/jobs/{id}/logs?after=0&limit=100` returns chronological
`items` and `next_cursor` across the video identity; installation `PUT stream/availability` accepts
`selected_workers`, `effective_capacity`, `active_workers`, `enabled`. Dashboard jobs add
`active_error` and `waiting_reason`. See [corrections report](docs/PHASE9_5_CORRECTIONS_REPORT.md)
for contracts, backup/deployment evidence, actual tests and user-only manual verification.

### Missing duration and livestream readiness

Stream downloads re-fetch YouTube watch metadata on each attempt and verify its video ID.
Explicit active, upcoming, or post-live processing indicators defer acquisition. A video merely
marked as originating from a livestream remains downloadable after it finishes. For ready recordings,
duration comes from the selected format, another format of the same video, then fresh
`videoDetails.lengthSeconds`. The dashboard's stored discovery duration does not establish readiness.

Missing reliable duration also defers acquisition rather than failing permanently. The backend
releases the worker and schedules checks after 5, 10, 20, then at most 30 minutes, for a default
12-hour window starting at the first deferral. Checks require the backend, connected extension,
workers and queue to be running; time spent paused or offline still counts toward the deadline.
Paused jobs stay paused; on resume, an elapsed deadline stops further readiness attempts.
These checks do not consume the normal failed-download retry budget. After expiry, the job shows
an actionable error; **Retry** starts a new readiness window without resetting ordinary failures.
Successful complete download clears the waiting fields. Existing failed `invalid_duration` jobs
remain failed until explicitly retried.

Configure `STREAM_READINESS_WINDOW_SECONDS` (43200), `STREAM_READINESS_BASE_DELAY_SECONDS` (300),
and `STREAM_READINESS_MAX_DELAY_SECONDS` (1800) in the environment; Docker Compose forwards them.
Values must be finite and positive, with maximum delay at least the initial delay. The deadline
is saved when waiting begins, so a restart or configuration change does not extend an existing window.
No new database migration or dependency is needed: optional readiness fields live in the job JSON.

Worker and dashboard job responses add nullable `readiness_wait_started_at` and
`readiness_deadline_at` (Unix seconds), and `readiness_check_count` (default 0). Existing
`retrying`/`next_retry_at` scheduling and report `failure_reason` carry the safe codes
`video_live`, `video_upcoming`, `recording_processing`, and `duration_unavailable`;
`readiness_wait_expired` marks expiry. A mismatched response reports `video_metadata_mismatch`
and follows the ordinary bounded failure policy. Dashboard rows show the waiting reason, next
check, and deadline. Container, EOF, duration, byte-count (when known), backend media validation,
and source cleanup after verified PDF generation remain mandatory.

Deploy the backend and frontend before reloading the rebuilt browser extension, then retry the
previously failed videos. Actual availability depends on YouTube finishing the recording; this
feature does not record active broadcasts or bypass access restrictions. Missing metadata alone
cannot establish that a video is live. No success is reported until existing integrity checks pass.

## Experimental branch release preparation

Phase 9.1–9.8 merge preparation and automated verification are recorded in
[the release preparation report](docs/RELEASE_PREPARATION_REPORT.md). The approved experimental PR
was merged after passing GitHub Actions and user acceptance.
Current deployment evidence is recorded in the [Phase 9.9 report](docs/PHASE9_9_REPORT.md).

## Homelab production preparation — Phase 9.8

Production targets **linux/amd64 only**, including builds from Apple Silicon.
Use the pull-only [production Compose](compose.production.yml),
[private environment template](deploy/production.env.example), and
[homelab installation/backup/rollback guide](docs/HOMELAB.md).
Phase 9.8 preparation evidence remains in the [Phase 9.8 report](docs/PHASE9_8_REPORT.md).
The subsequent automated deployment is documented below.

### Automated production deployment — Phase 9.9

Production workflow and operational status: [Phase 9.9 report](docs/PHASE9_9_REPORT.md).
GitHub Actions runs automatically only for pushes to `production`; other branch pushes and
pull requests do not trigger workflows. The Production workflow calls the reusable Quality
workflow once before deployment. Branch rules retain deletion and force-push protection; Quality
checks gate publication/deployment after the push rather than blocking the push itself.
Quality gates precede AMD64 image scanning/publication,
versioned extension packaging and homelab deployment. See [HOMELAB](docs/HOMELAB.md) for runner,
maintenance, backup and recovery details. The verified deployment is available at
http://192.168.0.100:8080 on the trusted LAN. Private image digests, extension artifact, actual
checks and accepted limitations are recorded in the report.
