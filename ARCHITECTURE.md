# Architecture — ytLecture2slide

Current architecture after Phase 8.2E dashboard integration. Earlier design/implementation evidence is preserved
in `docs/PHASE1_REPORT.md` through `docs/PHASE8_2B_REPORT.md` and the Chrome POC report.

The application remains a modular monolith: React dashboard, FastAPI backend and SQLite.
A separate regular-Chrome Manifest V3 extension captures lectures. No scheduler, download
executor, extraction executor or slide-processing executor is registered at application startup.

```mermaid
flowchart LR
    Dashboard --> API[FastAPI routes]
    API --> Channels[Channel and discovery services]
    Channels --> YouTube[YouTube Data API]
    API --> Library[Historical PDF Library]
    Extension[Chrome 1-4 worker tabs] --> Capture[Authenticated capture API]
    Capture --> Service[CaptureService]
    Service --> JPEG[Atomic JPEG storage]
    Service --> PDF[Async PyMuPDF executor concurrency=1]
    PDF --> Published[Capture PDFs]
    API --> History[Read-only processing history]
    Channels --> DB[(SQLite)]
    Library --> DB
    History --> DB
    Service --> DB
```

## Boundaries

- Presentation: `backend/app/api/` validates HTTP inputs and maps responses. Frontend features
  own pages; Zod-validated API clients are centralized under `frontend/src/services/`.
- Domain: channel/video/exclusion/capture/PDF contracts and read-only historical run models.
  Historical download status values remain with video metadata, without executable acquisition.
  The independent PDF cancellation protocol now belongs to the PDF domain.
- Application: channel management, manual discovery, keyword rules, capture orchestration and
  historical PDF access. `main.create_app` composes services and session factories explicitly.
- Infrastructure: SQLAlchemy models/SQLite, YouTube metadata client, JPEG validation/atomic
  publication, PyMuPDF generator/validator, safe storage initialization and database backup.
- Repositories isolate persistence. Historical processing repository supports only reads;
  legacy download mutation/recovery helpers and slide/extraction repositories are removed.

## Capture and storage

Content scripts inspect the authorized watch page and its HTMLVideoElement, perform paused
seeks and decoded `requestVideoFrameCallback` media-time validation in every tab, then
draw native frames into Canvas and encode JPEG once at 0.85. Up to 4 independent worker tabs
claim queued jobs, upload each JPEG directly, wait for backend acknowledgment, and release
the image from memory without IndexedDB or offscreen documents. Stale frames and access
failures are reported to the backend for centralized retry or user intervention.

Capture jobs have backend ownership, unique timestamp records, and renewable worker leases.
SQLite `BEGIN IMMEDIATE` transactions serialize short metadata writes while non-blocking
PyMuPDF generation runs on a dedicated single-worker `ThreadPoolExecutor` without holding DB
write transactions. Interrupted `generating_pdf` jobs recover automatically on startup if all
frames are valid. Captures live under `STORAGE_DIR/chrome-capture-poc`. Management endpoints accept either `CAPTURE_ADMIN_TOKEN` Bearer authentication or a server-side
`HttpOnly` admin session cookie (`GET/POST/DELETE /api/v1/capture/admin/session`), with
origin/CSRF validation and HTTPS enforcement for remote production origins. Extension pairing uses
rate-limited, 5-minute single-use pairing requests (`/api/v1/capture/pairing/requests`) verified
by a private client secret and approved in the dashboard Settings UI, with full connection
revocation support.

Historical PDFs use `PDF_DIR`. Their library/preview/download/ZIP paths remain bounded to this
root and preserve saved metadata even after channel deletion. Capture PDFs remain owned by the
capture API; unifying them with the dashboard library is outside cleanup scope. Startup creates
PDF/log/database directories only and never runs historical-media cleanup. The conservative,
descriptor-based storage cleanup utility remains independently testable and unregistered.

## Database compatibility

Alembic head is `f1a2b3c4d5e6` (`extension_pairing_requests`, extending `capture_installations`
with status/lifecycle columns and adding `capture_pairing_requests`, following `e1a2b3c4d5e6`
which removed retired `apscheduler_jobs` and orphaned `_alembic_tmp_videos` tables, and
`d9e2f3a4b5c6` `capture_orchestration`). All
historical tables, columns, indexes and foreign keys remain intact for history and migration
compatibility; existing `capture_jobs` and `capture_installations` rows are preserved and
backfilled during upgrade.

Online migration checks compare current and expected revisions. Before changing an existing
database, SQLite's online backup API includes committed WAL data, validates integrity and
atomically publishes a mode-0600 backup in `<database-parent>/backups`. Backup failure aborts
migration. No automatic deletion of backups or original data is performed. Stop writers before
production migration; migrations remain an operator/container startup action, not `create_all`.

## Deployment and retained dependencies

Docker Compose runs a private non-root backend and non-root Nginx frontend with readiness
checks and a persistent `/data` volume. HTTPS/access control remain deployment responsibilities.
Removed FFmpeg/Deno/OpenCV/yt-dlp/EJS/APScheduler system/runtime dependencies are absent from
the backend image. Playwright remains a frontend development dependency for E2E tests only.

Direct backend dependencies: FastAPI/Uvicorn (HTTP), Pydantic/pydantic-settings (validated
contracts/configuration), SQLAlchemy/Alembic (persistence/migrations), tzdata (IANA zones),
python-multipart (CSV uploads), httpx/isodate (YouTube HTTP/durations), PyMuPDF (JPEG/PDF work).
Dev dependencies: Pytest, Ruff, mypy and httpx2 (Starlette TestClient/capture response types).
Frontend runtime dependencies remain used by retained React/UI/query/router/schema/style code.
Extension runtime Zod validates messages/API/storage; its dev tools support packaging and
strict checks (`fake-indexeddb` and offscreen processing removed). No new dependency is added.

## Dashboard capture integration (Phase 8.2E)

- The existing TanStack Query/REST client polls live job pages every 2 seconds and inactive
  pages every 15 seconds; PDF Library refreshes every 10 seconds. Background polling follows
  Query visibility defaults. Session state is shared across pages; no WebSocket or second
  frontend job state machine is introduced.
- `api/capture_dashboard.py` is a thin authenticated adapter. `repositories/capture_dashboard.py`
  performs bounded SQL search/status/page queries and batched latest-job lookup for video IDs.
  Timings and estimates originate in the backend. Worker summaries join assigned metadata in
  one batch and independently mark stale heartbeats offline.
- Existing capture list/get methods serve committed state without inspecting every JPEG.
  Lease recovery, retry, completion and PDF generation retain full integrity checks. A failed
  completion commits its integrity diagnosis before returning a conflict.
- PDF Library uses a SQL UNION ALL view of existing `pdf_generations` and capture job payloads.
  No parallel permanent library or historical-record rewrite is introduced. A nullable
  `capture_job_id` distinguishes rows for the same video. Existing PDF services still handle
  bounded on-disk ZIP generation; capture entries use their existing file resolver.
- Capture PDFs generate into unique pending files, then atomically replace the published file
  only while the job remains generating. Cancellation signals stop generation and preserve
  an earlier published PDF. Completion callbacks release finished executor references.
- `app_settings.capture_dashboard_settings` persists validated capacity/interval overrides;
  no new schema revision is necessary. Existing jobs retain their saved schedules. The
  historical orchestration migration gained a type guard for malformed non-text payloads;
  no historical schema or valid-row behavior changes.
- Shared session-cookie authentication protects capture and, when capture is enabled, PDF
  library operations. Cookie mutations require a custom CSRF header, alongside origin and
  fetch-metadata checks. Extension Bearer authentication remains separate. Sessions are
  in-memory and expire across server restarts; installation credentials remain durable.

## Decisions and deferred work

Preserve historical API records, tables, files and source references while removing the
superseded frontend history client and unused progress component. Retain production capacity
1 until actual authorized four-tab Chrome verification supports raising it. No new dependency,
acquisition technology, scheduler, destructive migration or automatic media cleanup is added.
Phase 8.2F requires explicit user approval. See `docs/PHASE8_2E_REPORT.md` for acceptance limits.

## Phase 8.2D stabilization boundaries

`extension/src/decoded-frame.ts` requires a callback for every requested seek, even when the
clock is unchanged. Background `seeked` and elapsed-time shortcuts are removed. Callback
media time must match the backend timestamp; absent evidence times out and reports failure.
This protects accuracy without claiming reliable hidden/minimized throughput before live tests.

The existing capture-job JSON payload persists `startup_failure_count` and
`startup_next_retry_at`, with backward-compatible defaults and no schema migration. Backend
claims skip backoff-delayed jobs; `CAPTURE_MAX_RETRIES` bounds reported startup failures.
Timestamp and startup delays share `capture_recovery.retry_delay`. Explicit resume/failed
recovery resets startup budget. Extension preparation/quality retry loops are removed.
Lease expiry/restart reconciliation remains separate from reported startup failure counting.

Confirmed dashboard recapture uses the existing regeneration contract to create new jobs;
original files remain immutable. Job-row recapture passes the existing timestamp schedule and
source metadata, including orphan/direct jobs. No new acquisition stack, API route, scheduler,
dependency or Chrome permission. Capacity remains 1 pending live acceptance.

## Worker tab lifecycle follow-up (Phase 8.2D)

`extension/src/worker-tabs.ts` isolates native tab ownership/grouping/release from backend job
orchestration. A serialized tab-management queue prevents concurrent group creation; group
identity is recovered from proven owned tabs, never a title search. The existing trusted local
storage records job/video ownership and an opaque marker; the tab sessionStorage holds only
that marker. Recovery revalidates the video and marker through scripting before accepting new
tab/group IDs. Missing proof preserves tabs for review. User group collapse and active focus
are never changed. Mixed user groups are not adopted. Only `tabGroups` permission is added;
unused `activeTab` is removed. No dependency or backend contract changes.

Worker preparation receives zero for a fresh job or the first missing backend timestamp for a
resume, then uses the unchanged decoded media-time seek validation. Resolution recovery receives
the current timestamp. Successful backend completion authorizes owned-tab removal before PDF
completion; slot detachment prevents false onRemoved failures. Retained tabs restore layout and
discardability. Persisted running-pool and intentional-closing state support service-worker
wake/recovery without image storage, a second retry scheduler, or a new keep-alive mechanism.
SessionStorage survival through actual Chrome restart is still a live acceptance requirement.

Preparation's validated snapshot supplies the first matching backend timestamp, avoiding a
redundant paused seek. Stale queued callbacks are discarded within the same deadline; valid
paused decoded evidence remains mandatory. Adding tabs preserves an existing group's collapse;
unnecessary regrouping is skipped. Recovery stages records until proof is verified; matching
lecture tabs with unavailable proof block startup rather than opening replacements.

The suspect lecture has two verified 45-page captures and exact agreement at 19 suspect times.
Background startup/rendering remains unreliable. Chrome restart exposed missing ownership proof;
the final fail-safe guard has regression coverage but still needs controlled live acceptance.
Backend restart/recreation retained committed frames. Full live acceptance and completed 1/2/4
benchmarks remain open. User requested checkpoint/stop; workers stopped, default capacity 1.
See [the checkpoint report](docs/PHASE8_2D_STABILIZATION_REPORT.md).
