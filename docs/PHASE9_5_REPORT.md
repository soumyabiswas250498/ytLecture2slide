# Phase 9.5 — Dashboard and Extension UI Integration

Date: 2026-11-30. Status: implemented, automated verification passed, deployed for user review.
Scope stops at Phase 9.5. No Phase 9.6, Canvas removal, regular Chrome operation, live YouTube
acquisition experiment, commit, push or merge was performed.

## Implementation summary and UI changes

The primary Videos workflow now queues stream jobs through a transactional batch API. Individual,
selected and eligible-filtered queueing preserve exclusions, skip unfinished stream/Canvas jobs and
existing PDFs, and support explicit preserving recapture. Older stream jobs resolve video metadata
by YouTube identity. Videos displays lifecycle/transfer/extraction progress, PDF availability and
appropriate controls. A batched lookup includes historical Canvas/stream PDF identities without
per-row API calls or hashing. Existing original-YouTube links and greyed-out exclusions remain.

Processing Jobs shows the full authoritative lifecycle, filtering, search, order and pagination;
known download/upload bytes, totals, percent, speed, elapsed and ETA; validation/integrity result,
format, native dimensions and duration; screenshot counts/current scheduled timestamp/percentage/
throughput/ETA; PDF percentage, page count, final size and total elapsed. Unknown measurements use
an indeterminate progress indicator or dash. Validation, extraction and PDF durations are additive
processing fields. Earlier records without those measurements remain unknown.

Download Workers and Backend Processing are compact separate sections. Acquisition workers show
identity, assignment, stage, connection/heartbeat, transfer progress/speed/elapsed. Backend shows
configured capacity, active stages/progress and pending uploads. Native FFmpeg slots are never
presented as Chrome workers. Acquisition queue pause/resume is separate from individual job controls.

Job controls use existing Pause/Resume/Cancel/Retry and screenshot-only PDF regeneration endpoints.
Pending command acknowledgment disables conflicting controls. Exhausted explicit retries are hidden;
backend still enforces retry budgets. Cancellation and recapture require confirmation. Retrying a
post-upload failure reuses retained video; regeneration reuses retained/recoverable screenshots.
Recapture creates another job, preserving the original. Shared artifact buttons serve Videos/Jobs/
PDF Library. Legacy history retains existing Canvas controls and records behind an explicit toggle.
The library also offers screenshot viewing without loading an entire image collection.

Screenshot Viewer maximizes available image space while preserving aspect ratio and centring.
It provides first/previous/next/last, Arrow/Home/End keys, direct frame number, HH:MM:SS scheduled
timestamp, and native/fit views. Metadata remains paginated and only one authenticated image loads.
Archived screenshot recovery remains compatible. Video metadata now uses the existing centred Modal
at maximum 85vh, internal scrolling, responsive metadata columns and a full-width wrapped description.
Escape, outside-click and close-button dismissal remain supported. Synthetic screenshots were
visually inspected; desktop/mobile layout assertions pass.

## Extension popup

Save URL → Connect to Backend → Connected/Clear Connection and dashboard approval are preserved.
The popup adds the persistent 1–4 download-worker selection, actual active acquisition count,
backend capacity, Start workers and Stop workers, using existing acquisition assignments/progress.
Unknown speeds are shown honestly. Authentication secrets never appear in the popup or logs.

`selectedWorkers` persists independently of pairing in trusted Chrome local storage. The existing
runtime bridge supplies selection/running preference to offscreen without Chrome storage APIs there.
Effective new-claim capacity is min(selection, backend capacity), or zero while stopped. Existing
assignments keep polling, transferring and releasing retained media; Stop drains them safely.
Start/Stop does not introduce another job queue or retry scheduler. New installations default stopped.
Clear Connection stops the existing controller and clears only local connection/acquisition state;
committed backend videos, screenshots and PDFs remain. Complete local Blobs remain ephemeral.

The media engine, resolution strategy, bounded retention, pairing and security boundaries are
unchanged. The stream path owns hidden iframe resources rather than regular Chrome tabs; existing
acquisition finally-block cleanup releases them on success/cancellation/failure. Personal tabs are
never adopted or closed. Preserved Canvas tab-ownership code is unchanged.

The extension was rebuilt into ignored `extension/dist/`. Browser reload is intentionally manual.

## Settings, capacity and storage

The existing settings JSON adds validated processing_jobs, processing_max and acquisition_max.
There is no SQL migration. Download and backend processing capacities are independent:

- Download capacity defaults from CAPTURE_CONCURRENT_LIMIT and is persisted by the GUI within
  CAPTURE_MAX_WORKERS (supported maximum 4). Compose now forwards the existing maximum setting.
- STREAM_PROCESSING_LIMIT is both the environment default and operator hard ceiling (1–4).
  A persisted GUI processing preference applies within that ceiling. Lower environment ceilings
  clamp the saved preference on startup. Older saved settings lacking processing_jobs retain
  the environment default. Older clients saving other settings preserve the current processing choice.
- To permit a GUI processing choice above one, the operator must explicitly increase the environment
  ceiling and recreate the backend. This deployment preserves ceiling/download/processing capacity 1.
- Scheduler threads are provisioned to the operator ceiling, with persistent job/slot locks.
  Reducing GUI capacity blocks future work in those slots after any current job finishes.
  Occupied extension assignments similarly finish on capacity reduction.
- New dashboard stream requests freeze their configured screenshot interval. Recapture preserves
  saved timestamps; saving settings never rewrites existing schedules. JPEG quality stays fixed at 85;
  no new resolution configuration or acquisition strategy was introduced.

Settings measures stream video/partial usage, retained failed/cancelled source usage and stream
screenshots/PDFs alongside existing storage usage. Existing Canvas retention policy and verified
manual cleanup remain. Stream screenshots are counted and protected from that legacy deletion action.
Automatic screenshot deletion and failed/cancelled source deletion remain disabled.

## API and architecture

Modular monolith retained. Domain projections, repository SQL and application queue policy are
separate. Existing capture/stream jobs, pairing, settings persistence, SQLite serialization and
REST authentication/CSRF remain. No dependency, communication service or new SQL schema is added.

Additive administrator endpoints under `/api/v1/stream`:

| Endpoint | Contract |
| --- | --- |
| POST dashboard/queue | Existing CreateCaptureJobsRequest input; created StreamJobs and skipped identifier/reason entries. Successful queueing explicitly starts the acquisition queue. |
| GET dashboard/jobs | Search/status/order/page/page_size and repeated video_ids; latest job per requested video in SQL, including old identity links; eligibility, elapsed/retry countdown and retry capability. |
| GET dashboard/overview | Batched acquisition workers/assignments, active backend jobs, pending upload count, separate capacities and acquisition queue flag. |

Existing capture/admin/settings adds processing_jobs and reported operator maxima. Stream request
JSON adds optional interval_seconds; StreamJob adds optional video_db_id. Processing adds format_name
and per-stage durations with backward-compatible defaults. Video listings add optional pdf_job_id,
keeping the existing historical pdf_available meaning and valid artifact routing. Saving pre-9.5
stream payloads preserves existing indexed video/library links.

TanStack Query polls active job/overview queries every 2 seconds and idle queries every 15 seconds;
PDF Library polls every 30 seconds. In-flight requests are deduplicated, signals abort on unmount,
and protected 401 responses invalidate the shared session to stop job polling. Backend restart
requires dashboard sign-in again, while extension pairing remains durable. Polling reads persisted
metadata, never media hashes; no per-video/per-worker HTTP loop or WebSocket is introduced.

## Time formatting

Dashboard duration formatting lives in lib/utils and preserves hours beyond 24. Wall-clock display
uses a distinct date/time formatter with seconds and an explicit timezone. Extension transfer displays
reuse formatTime; visible diagnostic timestamps retain their date/UTC zone with HH:MM:SS. Structured
trace storage still retains original precision. Python PDFs, native processing and the standalone CLI
share domain/time_format; the previous infrastructure import remains compatible. Numeric API values,
database timestamp types, timezone-aware storage and existing PDFs were not rewritten.

## Cleanup and dependencies

Removed the Videos global debounce timer in favour of an effect with unmount cleanup, duplicated
primary Canvas progress/action routing, repeated bulk per-job control requests, duplicate PDF byte
formatting and duplicated Python duration logic. Shared artifact actions remove repeated preview/
download/viewer markup. Removed unused imports and obsolete primary workflow text. Legacy modules,
working compatibility and regression coverage remain. No source file was physically removed.

Dependencies added: **none**. Existing React/TanStack Query/Lucide/Zod, FastAPI/Pydantic/SQLAlchemy,
PyMuPDF, native FFmpeg and standard libraries suffice. CI now checks for the native tools introduced
in Phase 9.4. E2E fixture workers run serially to prevent competing over the shared synthetic queue.

## Actual verification results

| Check | Result |
| --- | --- |
| Complete backend Pytest | **282 passed**, 5 existing PyMuPDF/SWIG deprecation warnings |
| Complete frontend Vitest | **86 passed / 16 files** |
| Complete extension Vitest | **218 passed / 24 files** |
| Local Playwright, isolated storage/bundled browser | **15 passed** |
| Docker Playwright, separate project/volume/test credentials | **15 passed** |
| Backend Ruff lint and format | Passed; 101 Python files formatted |
| Strict backend mypy | Passed; 98 source files |
| Strict standalone CLI mypy, Ruff and --help | Passed |
| Frontend and extension ESLint/Prettier/strict TypeScript | Passed |
| Frontend and extension production/content builds | Passed |
| Final backend/frontend Docker image builds | Passed |
| Compose validation, deployed health, nginx -t | Passed |
| Deployed Alembic check | No new upgrade operations detected |
| SQLite integrity and original data/media audit | Passed, details below |
| git diff --check | Passed |

New coverage includes atomic individual/bulk queueing, duplicate/exclusion/PDF prevention, explicit
recapture, all lifecycle projections and UI states, transfer/unknown metrics, extraction/PDF progress,
independent capacities/persistent settings/old-client compatibility, CSRF and missing authentication,
worker preference persistence/backend cap/drain-stop, HH:MM:SS beyond 24 hours, screenshot navigation,
centred wrapped metadata, session-expiry polling cleanup and non-overlap/unmount cancellation.
Existing processing tests cover native validation, retained-video extraction/PDF retries, cancellation,
restart/recovery and independent execution. E2E uploads synthetic authorized 120-second media through
a fixture worker, verifies native output/regeneration, legacy PDF recovery, authenticated artifacts,
mobile/table layouts and expired sessions. No tests acquire live YouTube media or operate regular Chrome.

Initial E2E failures were corrected by waiting for debounced filters/actual asynchronous PDF completion,
following the existing upload authorization stage and serializing shared-queue fixture tests. Tests
were retained and rerun; no failures were hidden or skipped. A noncanonical root --config Ruff invocation
misclassified existing import groups; the canonical backend-directory checks above pass without broad
unrelated reformatting. Existing jsdom navigation diagnostics, dependency Rollup annotation warnings,
frontend bundle-size warning and SWIG warnings remain nonfatal.

## Deployment and preservation evidence

Deployed healthy backend/frontend at **http://127.0.0.1:8080** from the tested images, without volume
removal, application reset, schema migration, credential rotation or job/settings mutation. The extension
build is ready for manual reload. Production download capacity, processing capacity and operator
processing ceiling all remain **1**. Authenticated read-only proxy smoke checks returned 200 for
stream jobs/overview, settings, dashboard stats, videos and the unified PDF library; root/readiness
also returned 200. Alembic reports no pending upgrade operations; SQLite integrity is `ok`.

Verified pre-deployment database backup inside the existing volume:
`/data/database/backups/app.0e20cdec91994516aa1e29abe998d603.db`.
Pre-deployment artifact/count manifest:
`/data/database/backups/app.0e20cdec91994516aa1e29abe998d603.audit.json`.
Post-deployment verification:
`/data/database/backups/app.0e20cdec91994516aa1e29abe998d603.audit.verified.json`.

- All **13 job identities**, **378 frame records**, **26 videos**, **3 channels** and **4 worker
  records** remain. The **10 Canvas payloads match exactly**.
- Channels, videos, app settings, frame records/retries, pairing requests and historical PDF records
  match the backup exactly. Durable installation/pairing credentials match; runtime last-seen
  heartbeats may advance normally. Administrator/private environment configuration was not edited.
- All **385 original JPEG/PDF/source-video artifact sizes and SHA-256 hashes match**.
- Synthetic tests used only separate local storage and separate Docker project volumes. Temporary
  verification stacks were stopped afterward; their volumes and the production volume were preserved.

Automatic approval review initially rejected deployment because it could not verify trusted explicit
authorization and cited service/shared-data risk. Section 16 of the user's attached request was then
read and quoted as deployment authorization, together with the verified backup and passing fixtures.
The same deployment action was subsequently approved. No rejection was bypassed by indirect execution.

## Manual reload and testing

1. Open regular Chrome yourself, visit chrome://extensions and Reload the existing unpacked
   extension pointing to this repository's extension/dist. Keep the same installation/profile;
   do not remove it or clear pairing. Reopening the popup should retain your selected worker count.
2. Open http://127.0.0.1:8080 and sign in again under Settings → Connected Extensions after backend
   restart. Existing extension pairing should remain Connected. Only use Save URL/Connect/Approve
   if it is not already paired. Verify independent capacities and storage usage in Settings.
3. In Videos, queue one authorized eligible lecture or a selected batch. Confirm excluded rows remain
   disabled, repeated queueing skips active/completed work and explicit recapture preserves originals.
4. In the popup select a permitted download worker count, click Start workers and monitor downloading/
   uploading. Close/reopen the popup to check preference persistence. Stop workers should stop future
   claims while finishing current assignments; use dashboard Pause/Cancel to control an active job.
5. Watch Processing Jobs advance uploaded → validating → extracting → generating PDF → completed.
   Download Workers becomes idle while backend processing continues independently. Check unknown ETA
   handling, real screenshot counts, final size and failure reasons. Test Pause/Resume on a separate
   authorized job; Retry a recoverable failure without unnecessary acquisition.
6. Preview screenshots, navigate using buttons/keyboard/frame number, and toggle fit/native resolution.
   Verify wrapped bilingual metadata and Escape/outside dismissal. Preview/download the final PDF,
   regenerate from screenshots and check historical Canvas PDFs/archived screenshot recovery.
7. Use confirmed Cancel/Recapture only on appropriate test jobs. Clear Connection should stop local
   acquisition while preserving committed backend artifacts. Reload/browser restart loses ephemeral
   media; backend-controlled retry may require reacquisition. Never delete retained source files to
   simulate a normal retry, and never remove the application-data volume.

## Acceptance and remaining limitations

All Phase 9.5 implementation and automated/deployment acceptance criteria are satisfied within the
recorded scope. Live Chrome acquisition reliability and browser lifecycle/throughput remain **separate,
user-assisted acceptance requirements**, not established by synthetic HTTP workers. No new live Chrome
claim is made. Validation, extraction and failure recovery continue to have the Phase 9.4 format/codec,
bounded retry and local native-tool limitations.

Unknown historical stage metrics cannot be reconstructed. Durations include elapsed wall time across
interruptions; polling reflects sampled progress rather than a continuously animated timer. Idle library
publication visibility can lag up to 30 seconds. Stop workers drains current assignments; it is not an
immediate cancellation. Browser/offscreen loss still discards ephemeral complete Blobs. Stream screenshot
retention currently measures/protects originals; existing manual automatic-disabled cleanup applies to
verified Canvas archives. No automatic failed/cancelled source deletion, new media strategy or dependency.

Pending work: user reload/manual review and the separate live Chrome acceptance cases above.
Phase 9.6 and Phase 9.7 remain unstarted. No commit, push or merge.

## Files created, modified and removed

The following inventory records this phase's source/documentation changes. Build/test outputs are ignored;
no generated media, database, backup, credential or private configuration was committed.

Created:

- `backend/app/domain/stream_dashboard.py`
- `backend/app/domain/time_format.py`
- `backend/app/repositories/stream_dashboard.py`
- `backend/app/services/stream_dashboard.py`
- `backend/tests/test_stream_dashboard.py`
- `docs/PHASE9_5_REPORT.md`
- `frontend/e2e/stream-dashboard.spec.ts`
- `frontend/src/features/capture/artifact-actions.tsx`
- `frontend/src/features/capture/stream-controls.test.tsx`
- `frontend/src/features/capture/stream-controls.tsx`
- `frontend/src/features/jobs/stream-polling.test.tsx`
- `frontend/src/features/videos/video-details.test.tsx`
- `frontend/src/features/videos/video-details.tsx`
- `frontend/src/lib/utils.test.ts`
- `frontend/src/services/stream.ts`
- `frontend/src/test/stream-fixture.ts`

Modified:

- `.env.example`
- `.github/workflows/ci.yml`
- `ARCHITECTURE.md`
- `CHANGELOG.md`
- `PLANS.md`
- `README.md`
- `REQUIREMENTS.md`
- `backend/app/api/stream.py`
- `backend/app/api/videos.py`
- `backend/app/domain/capture_dashboard.py`
- `backend/app/domain/stream.py`
- `backend/app/infrastructure/pdf_generator.py`
- `backend/app/repositories/capture_dashboard.py`
- `backend/app/repositories/stream.py`
- `backend/app/repositories/videos.py`
- `backend/app/services/capture.py`
- `backend/app/services/capture_storage.py`
- `backend/app/services/stream_processing.py`
- `backend/scripts/seed_dashboard_verification.py`
- `docker-compose.yml`
- `extension/popup.html`
- `extension/src/popup.test.ts`
- `extension/src/popup.ts`
- `extension/src/stream-background.ts`
- `extension/src/stream/contracts.ts`
- `extension/src/stream/media.test.ts`
- `extension/src/stream/offscreen.test.ts`
- `extension/src/stream/offscreen.ts`
- `extension/src/stream/trace.test.ts`
- `extension/src/stream/trace.ts`
- `frontend/e2e/capture-dashboard.spec.ts`
- `frontend/e2e/videos.spec.ts`
- `frontend/playwright.config.ts`
- `frontend/src/components/ui/modal.tsx`
- `frontend/src/features/capture/capture-controls.tsx`
- `frontend/src/features/capture/screenshot-viewer.test.tsx`
- `frontend/src/features/capture/screenshot-viewer.tsx`
- `frontend/src/features/capture/use-capture-session.ts`
- `frontend/src/features/capture/video-capture-toolbar.tsx`
- `frontend/src/features/jobs/processing-jobs-page.test.tsx`
- `frontend/src/features/jobs/processing-jobs-page.tsx`
- `frontend/src/features/library/pdf-library-page.tsx`
- `frontend/src/features/settings/capture-settings-section.tsx`
- `frontend/src/features/settings/connected-extensions-section.tsx`
- `frontend/src/features/settings/storage-section.tsx`
- `frontend/src/features/videos/videos-page.test.tsx`
- `frontend/src/features/videos/videos-page.tsx`
- `frontend/src/lib/utils.ts`
- `frontend/src/services/api.ts`
- `frontend/src/services/videos.ts`
- `scripts/stream_control.py`

Removed files: none. Redundant logic/markup removal is described above.
