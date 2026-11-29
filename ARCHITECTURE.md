# Architecture — ytLecture2slide

Current architecture after Phase 8.2C/8.2D. Earlier design/implementation evidence is preserved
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
seeks and readiness checks (adapting background-tab `requestAnimationFrame` throttling), then
draw native frames into Canvas and encode JPEG once at 0.85. Up to 4 independent worker tabs
claim queued jobs, upload each JPEG directly, wait for backend acknowledgment, and release
the image from memory without IndexedDB or offscreen documents. Stale frames and access
failures are reported to the backend for centralized retry or user intervention.

Capture jobs have backend ownership, unique timestamp records, and renewable worker leases.
SQLite `BEGIN IMMEDIATE` transactions serialize short metadata writes while non-blocking
PyMuPDF generation runs on a dedicated single-worker `ThreadPoolExecutor` without holding DB
write transactions. Interrupted `generating_pdf` jobs recover automatically on startup if all
frames are valid. Captures live under `STORAGE_DIR/chrome-capture-poc`. Management endpoints
require `CAPTURE_ADMIN_TOKEN`, origin/CSRF validation, and HTTPS for remote production origins,
while `/api/v1/capture/register` enforces pairing rate limiting.

Historical PDFs use `PDF_DIR`. Their library/preview/download/ZIP paths remain bounded to this
root and preserve saved metadata even after channel deletion. Capture PDFs remain owned by the
capture API; unifying them with the dashboard library is outside cleanup scope. Startup creates
PDF/log/database directories only and never runs historical-media cleanup. The conservative,
descriptor-based storage cleanup utility remains independently testable and unregistered.

## Database compatibility

Alembic head is `d9e2f3a4b5c6` (`capture_orchestration`, extending `capture_jobs` with
orchestration/lease columns and adding `capture_workers` and `capture_frame_retries`). All
historical tables, columns, indexes and foreign keys remain intact for history and migration
compatibility; existing `capture_jobs` rows are preserved and backfilled during upgrade.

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

## Decisions and deferred work

Remove executable legacy code while preserving historical schema and records. Keep a read-only
history page and existing historical PDF Library intact. Phase 8.2E dashboard redesign and
PDF Library integration for capture PDFs remain deferred.
