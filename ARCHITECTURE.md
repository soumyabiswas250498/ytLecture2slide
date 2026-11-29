# Architecture — ytLecture2slide

Current architecture after Phase 8.2A. Earlier design/implementation evidence is preserved in
`docs/PHASE1_REPORT.md` through `docs/PHASE8_REPORT.md` and the Chrome POC report.

The application remains a modular monolith: React dashboard, FastAPI backend and SQLite.
A separate regular-Chrome Manifest V3 extension captures lectures. No scheduler, download
executor, extraction executor or slide-processing executor is registered at application startup.

```mermaid
flowchart LR
    Dashboard --> API[FastAPI routes]
    API --> Channels[Channel and discovery services]
    Channels --> YouTube[YouTube Data API]
    API --> Library[Historical PDF Library]
    Extension[Chrome Canvas capture] --> Outbox[IndexedDB outbox]
    Outbox --> Capture[Authenticated capture API]
    Capture --> Service[CaptureService]
    Service --> JPEG[Atomic JPEG storage]
    Service --> PDF[PyMuPDF generation and validation]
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
seeks and readiness checks, then draw native frames into Canvas and encode JPEG once at 0.85.
The worker authenticates backend calls. An offscreen document runs the current single capture
loop and persists frames in IndexedDB before upload. Successful acknowledgement deletes only
that extension outbox entry; committed backend screenshots remain. Explicit Resume drains
pending images before continuing. Stale frames and access failures pause for human action.
Only Canvas executes; no tab stream, visible-tab call, strategy selection or fallback remains.
Historical strategy tags in stored sessions/frames remain readable to recover pending data;
resumed capture is explicitly Canvas. Keep installation IDs, storage keys and backend contracts.

Capture jobs have installation ownership and unique timestamp records. SQLite transactions
serialize mutation and protect idempotency. Capture capacity remains configured by the existing
POC limit; it is not a worker lease. Captures live under `STORAGE_DIR/chrome-capture-poc`.
The capture PDF generator uses the exact ordered JPEGs, independent of removed slide services.
PDF validation checks page count and embedded dimensions before atomic publication. The existing
POC PDF transaction can still delay other capture writes; redesign is deferred.

Historical PDFs use `PDF_DIR`. Their library/preview/download/ZIP paths remain bounded to this
root and preserve saved metadata even after channel deletion. Capture PDFs remain owned by the
capture API; unifying them with the dashboard library is outside cleanup scope. Startup creates
PDF/log/database directories only and never runs historical-media cleanup. The conservative,
descriptor-based storage cleanup utility remains independently testable and unregistered.

## Database compatibility

Alembic history is unchanged; the current head is `c8a1b2c3d4e5`. No schema deletion or new
revision is needed. Retain channels/videos/app_settings, capture installations/jobs/frames,
PDF generations, extraction and slide records, channel board profiles and historical run/video
records. Their columns, indexes and foreign keys remain for history and migration compatibility;
PDF `source_slide_generation` references are preserved. Old persistent pipeline settings are
inert data, without a read/write scheduling API. A pre-existing APScheduler table may remain
in an older database but is never loaded or executed.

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
Extension runtime Zod validates messages/API/storage; its dev tools and fake-indexeddb support
packaging, strict checks and durable-outbox tests. No new dependency is introduced.

## Decisions and deferred work

Remove executable legacy code while preserving historical schema and records. Keep a read-only
history page and existing capture/API behavior throughout cleanup. Do not add compatibility
executors or a replacement pipeline. IndexedDB, offscreen orchestration and its watchdog remain
because backend-controlled missing-frame recovery is not yet operational. Four workers, leases,
assignment, discovery optimization and final dashboard redesign need a later approved phase.
