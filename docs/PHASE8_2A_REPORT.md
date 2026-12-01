# Phase 8.2A — Legacy removal and repository cleanup

## Pre-removal dependency audit

| Area | Classification and boundary |
| --- | --- |
| FastAPI, health, logging, errors | Retain; remove obsolete startup/shutdown registrations |
| Channels, discovery, videos, keyword exclusions | Retain; remove download actions and mutation helpers |
| Download/FFprobe/FFmpeg/Deno/EJS/process adapters | Remove; exclusively support discontinued acquisition |
| Extraction, smartboards, cropping, perspective, adaptive sampling, deduplication, obstruction, reconstruction | Remove services, contracts, routes, repositories and exclusive tests/benchmarks |
| Pipeline executors, retries, scheduler, automatic cleanup | Remove; no replacement workers in this phase |
| Pipeline history | Refactor to read-only repository/routes and Processing Jobs table |
| PDF generator/validator, storage integrity, ZIP/download/library | Retain; detach library service from slide processor and executor |
| Database and migrations | Retain all historical schema/versions; no destructive schema migration justified |
| Chrome capture API, pairing, timestamp checks, idempotence, uploads, PDFs | Retain accepted path and API contracts |
| Extension capture strategies | Remove tab stream/visible-tab selection/fallback/permissions; retain Canvas and resolution/readiness checks |
| Extension IndexedDB, orchestration, watchdog, pending metadata | Defer removal; pending images still require existing outbox recovery |
| Frontend | Retain layout/navigation/pages/shared UI; remove legacy actions, statistics, comparisons and scheduling settings |
| Docker/env/dependencies/locks | Remove acquisition/imaging/scheduler runtime requirements; preserve frontend Playwright testing |
| Tests/fixtures/scripts | Remove only exclusive legacy coverage; adapt retained PDF and exclusion coverage |
| Historical phase reports | Retain as historical evidence; current docs supersede retired behavior |
| Existing storage/configuration/credentials | Preserve all; inventory sizes without deletion |

No Playwright acquisition or noVNC/Xvfb/x11vnc/Websockify runtime was found.

## Implementation summary and architecture

Completed legacy code removal on `feature/chrome-extension-capture`. No commit, push or
merge was performed. Pre-existing uncommitted POC changes were preserved and adapted in place.
The modular monolith and accepted stack remain. No new dependency or worker architecture was
introduced. Shared PDF cancellation and historical download status contracts moved into their
retained domains. The PDF Library service no longer requires slide services or a thread pool.
Processing history routes/repository are read-only. No legacy recovery/scheduler/cleanup runs
at startup. Canvas is the sole new/resumed acquisition path; the existing capture API is unchanged.

## Removed modules and files

The following file inventory is measured against the working tree before cleanup, including
pre-existing untracked POC files, rather than against HEAD alone:

- `backend/app/api/extractions.py`
- `backend/app/api/slides.py`
- `backend/app/domain/downloads.py`
- `backend/app/domain/extraction.py`
- `backend/app/domain/slides.py`
- `backend/app/infrastructure/frame_extractor.py`
- `backend/app/infrastructure/media_probe.py`
- `backend/app/infrastructure/processes.py`
- `backend/app/infrastructure/ytdlp_downloader.py`
- `backend/app/repositories/extractions.py`
- `backend/app/repositories/slides.py`
- `backend/app/services/downloader.py`
- `backend/app/services/extraction.py`
- `backend/app/services/imaging/__init__.py`
- `backend/app/services/imaging/board.py`
- `backend/app/services/imaging/obstruction.py`
- `backend/app/services/imaging/pipeline.py`
- `backend/app/services/imaging/reconstruction.py`
- `backend/app/services/imaging/similarity.py`
- `backend/app/services/pipeline.py`
- `backend/app/services/pipeline_cleanup.py`
- `backend/app/services/scheduler.py`
- `backend/app/services/slides.py`
- `backend/scripts/benchmark_extraction.py`
- `backend/scripts/benchmark_slides.py`
- `backend/tests/test_downloader.py`
- `backend/tests/test_extraction.py`
- `backend/tests/test_pipeline.py`
- `backend/tests/test_slides.py`
- `frontend/e2e/extraction.spec.ts`
- `frontend/e2e/pipeline.spec.ts`
- `frontend/e2e/slides.spec.ts`
- `frontend/src/features/videos/extraction-controls.test.tsx`
- `frontend/src/features/videos/extraction-controls.tsx`
- `frontend/src/features/videos/frame-preview.tsx`
- `frontend/src/features/videos/pdf-controls.test.tsx`
- `frontend/src/features/videos/pdf-controls.tsx`
- `frontend/src/features/videos/slide-controls.test.tsx`
- `frontend/src/features/videos/slide-controls.tsx`
- `frontend/src/features/videos/slide-preview.tsx`
- `frontend/src/features/videos/unified-bulk-toolbar.test.tsx`
- `frontend/src/features/videos/unified-bulk-toolbar.tsx`
- `frontend/src/services/extractions.ts`
- `frontend/src/services/slides.ts`

Removed code also includes acquisition/progress/bulk schemas and routes, service composition
and lifecycle hooks, PDF slide-generation jobs/recovery, repository write helpers, channel crop
APIs, automatic scheduling settings/UI, legacy per-video processing controls and comparisons,
and the extension's rendered strategy/fallback/bitmap-crop implementation. Historical strategy
names remain in persisted-data validation only so queued screenshots are still recoverable.

## Retained modules and reasons

| Modules | Reason |
| --- | --- |
| `api/health`, FastAPI factory, core config/logging/errors | Application and error-handling foundation |
| Channels, videos, discovery, exclusions and YouTube adapter | Metadata management and manual discovery remain required |
| Capture domain/API/service/repository/models and migration | Authentication, ownership, timestamp validation, idempotence, screenshots and PDFs |
| `infrastructure/pdf_generator.py`, `domain/pdfs.py` | Independent PyMuPDF generation, validation and cancellation contract |
| PDF repository/service/API | Existing Library, metadata, bounded paths, downloads and ZIPs |
| `services/storage_cleanup.py` | Reusable conservative safety utility; detached from extraction persistence and never automatically invoked |
| SQLAlchemy historical records and all migrations | Preserve metadata, history and historical generation references |
| Pipeline read models/repository/GET routes | Preserve recorded history without executors or retry actions |
| Extension IndexedDB/offscreen/controller/watchdog and historical metadata tags | Existing pending screenshot recovery is still required |
| Dashboard/shared UI primitives/navigation; Channels/Videos/Jobs/Library/Settings | Preserve workspace; no final dashboard redesign |
| Frontend Playwright and E2E infrastructure | Frontend verification only; no video acquisition |
| Historical phase reports and ignored validation media/scripts | Evidence/user storage; not current executable application code |

## Created and modified files

Created in this phase:

- `backend/app/infrastructure/database_backup.py`
- `backend/tests/test_cleanup.py`
- `extension/src/capture.test.ts`
- `docs/PHASE8_2A_REPORT.md`

Modified retained backend files: `app/main.py`; `app/core/config.py`, `errors.py`;
`app/api/channels.py`, `videos.py`, `settings.py`, `pdfs.py`, `pipeline.py`, `capture.py`;
`app/domain/videos.py`, `pdfs.py`, `pipeline.py`; `app/infrastructure/storage.py`,
`pdf_generator.py`; `app/repositories/videos.py`, `settings.py`, `pdfs.py`, `pipeline.py`;
`app/services/pdfs.py`, `storage_cleanup.py`, `capture.py`; `migrations/env.py`,
`pyproject.toml`, `uv.lock`, `Dockerfile`; retained tests `conftest.py`, `test_channels.py`,
`test_discovery.py`, `test_exclusion.py`, `test_foundation.py`, `test_pdfs.py`,
`test_stabilization.py`.

Modified frontend files: `src/app.tsx`; Dashboard, Processing Jobs, Settings and Videos pages;
Jobs/Settings/Videos retained tests; services `channels.ts`, `videos.ts`, `settings.ts`,
`pdfs.ts`, `pipeline.ts`; `playwright.config.ts`; E2E Videos and PDF tests. The PDF E2E now
previews an existing PDF instead of invoking retired slide generation. E2E launches use
fresh temporary storage and configurable ports, preventing changes to historical `storage/e2e`.

Modified extension files: `src/browser.ts`, `capture.ts`, `contracts.ts`, `controller.ts`,
`geometry.ts`, `geometry.test.ts`, `offscreen.ts`, `popup.ts`, `resolution.test.ts`,
`worker.ts`; `popup.html`, `vite.config.ts`. Installation identity/storage keys are unchanged.

Other modifications: `.env.example`, `docker-compose.yml`, `.github/workflows/ci.yml`,
README, REQUIREMENTS, ARCHITECTURE, PLANS, CHANGELOG and the Chrome POC report follow-up.
Npm lockfiles were regenerated with `npm install --package-lock-only --ignore-scripts --offline`
in both packages; package manifests/dependency purposes are unchanged, so npm produced no lock diff.
`frontend/nginx.conf` and the capture migration/files were already uncommitted POC work; retained.
Ignored runtime outputs/backups and the reloaded `extension/dist` are not Git artifacts.

## Dependency and configuration cleanup

Removed direct Python runtime dependencies: `yt-dlp`, `yt-dlp-ejs`, `opencv-python-headless`,
`numpy`, `scikit-image`, `apscheduler`. No dependency added. `httpx2` is retained in development
because Starlette TestClient and existing capture test response annotations require it; a trial
removal failed collection and was corrected before final verification.

Removed packages from the regenerated uv lock: `apscheduler`, `imageio`, `lazy-loader`, `networkx`, `numpy`, `opencv-python-headless`, `pillow`, `scikit-image`, `scipy`, `tifffile`, `tzlocal`, `yt-dlp`, `yt-dlp-ejs`.

Every retained direct backend dependency has its purpose documented in ARCHITECTURE.
Frontend direct dependencies remain used by React/rendering/router/query, Zod and shared
Radix/Tailwind/class helpers. Extension Zod validates boundaries; fake-indexeddb supports
outbox tests; remaining dev dependencies implement build/lint/type/test workflows.

Removed Deno image stage, FFmpeg system installation and runtime smoke checks from Docker/CI.
Removed download/extraction/slide/scheduler/pipeline/automatic-cleanup and obsolete `TEMP_DIR`
configuration from typed settings, Compose and `.env.example`. Historical private `.env` and
credentials were not edited. Existing persisted pipeline settings are inert. CI now verifies
the retained non-root runtime and extension checks; hosted CI itself was not run.

## Removed API endpoints

These method/path pairs are removed relative to the pre-cleanup tracked implementation.
Existing capture endpoints and retained channel/discovery/library contracts remain unchanged.

| Method | Path |
| --- | --- |
| DELETE | `/api/v1/channels/{channel_id}/board-profile` |
| GET | `/api/v1/channels/{channel_id}/board-profile` |
| PUT | `/api/v1/channels/{channel_id}/board-profile` |
| POST | `/api/v1/pdfs/bulk` |
| POST | `/api/v1/pipeline/runs` |
| GET | `/api/v1/pipeline/runs/active` |
| POST | `/api/v1/pipeline/runs/{run_id}/cancel` |
| POST | `/api/v1/pipeline/runs/{run_id}/retry-failed` |
| GET | `/api/v1/pipeline/scheduler` |
| POST | `/api/v1/pipeline/videos/{video_id}/cleanup` |
| GET | `/api/v1/settings/pipeline` |
| PUT | `/api/v1/settings/pipeline` |
| GET | `/api/v1/videos/downloads/active` |
| POST | `/api/v1/videos/downloads/bulk` |
| POST | `/api/v1/videos/extractions/bulk` |
| GET | `/api/v1/videos/extractions/config` |
| POST | `/api/v1/videos/slides/bulk` |
| GET | `/api/v1/videos/slides/config` |
| DELETE | `/api/v1/videos/{video_id}/download` |
| POST | `/api/v1/videos/{video_id}/download` |
| POST | `/api/v1/videos/{video_id}/download/cancel` |
| GET | `/api/v1/videos/{video_id}/download/progress` |
| POST | `/api/v1/videos/{video_id}/download/retry` |
| DELETE | `/api/v1/videos/{video_id}/extraction` |
| GET | `/api/v1/videos/{video_id}/extraction` |
| POST | `/api/v1/videos/{video_id}/extraction` |
| POST | `/api/v1/videos/{video_id}/extraction/cancel` |
| POST | `/api/v1/videos/{video_id}/extraction/retry` |
| GET | `/api/v1/videos/{video_id}/frames` |
| GET | `/api/v1/videos/{video_id}/frames/{filename}` |
| POST | `/api/v1/videos/{video_id}/pdf` |
| POST | `/api/v1/videos/{video_id}/pdf/cancel` |
| POST | `/api/v1/videos/{video_id}/pdf/retry` |
| DELETE | `/api/v1/videos/{video_id}/slide-processing` |
| GET | `/api/v1/videos/{video_id}/slide-processing` |
| POST | `/api/v1/videos/{video_id}/slide-processing` |
| POST | `/api/v1/videos/{video_id}/slide-processing/cancel` |
| POST | `/api/v1/videos/{video_id}/slide-processing/retry` |
| GET | `/api/v1/videos/{video_id}/slides` |
| GET | `/api/v1/videos/{video_id}/slides/{generation}/{filename}` |

`GET /pipeline/runs` and `GET /pipeline/runs/{id}` now read historical records directly;
`estimated_remaining_seconds` is null because there is no live historical executor.
`GET/DELETE /videos/{id}/pdf` remain for existing metadata/deletion consumers. The dashboard
uses the existing library deletion route. HTTP POST for retired PDF generation returns 405
where the same resource retains GET/DELETE; removed route groups return 404.

## Database migration and integrity

No new schema revision or destructive migration was added. All prior Alembic versions are
unchanged; head remains `c8a1b2c3d4e5`. Fresh upgrade and metadata comparison pass. A verified
pre-restart POC backup was created at
`storage/chrome-capture-validation/database/backups/app.245613edacfd4f0c97c0b0d6582e6cf4.db`.
Online pending migrations now back up existing databases using SQLite backup (including
committed WAL content), integrity-check the copy and atomically publish with mode 0600.
Backup failure aborts migration. Revision-inspection transactions end before Alembic owns
the migration transaction; regression tests caught and verified this boundary.

Retain `extractions`, `slide_processing`, `channel_board_profiles`, legacy columns on `videos`,
`pdf_generations.source_slide_generation`, `pipeline_runs`, `pipeline_run_videos` and all their
indexes/foreign keys for historical provenance/migration compatibility. Preserve `app_settings`
values. An existing `apscheduler_jobs` table in another deployment is inert and can remain;
new databases do not create it. No schema shrink solely for aesthetics.

The main `storage/database/app.db` and historical E2E database are byte-identical to baseline.
The main database has zero channel/video/PDF/history records in this workspace; no production
slide PDF was available there for live download testing. Historical library behavior is
verified with seeded real valid PDFs in regressions and a browser preview fixture. Existing
capture PDFs were actually served and verified below.

## Storage inventory and preservation

Logical file sizes measured after verification (bytes; not filesystem block allocation):

| Directory | Bytes | Classification |
| --- | ---: | --- |
| `storage/browser-lecture-acceptance` | 103,317 | Historical media/validation; obsolete for runtime, preserve |
| `storage/browser-pdf-benchmark` | 111,570,223 | Historical media/validation; obsolete for runtime, preserve |
| `storage/chrome-capture-validation` | 32,943,368 | Retain active capture/database/artifacts |
| `storage/database` | 143,360 | Retain active capture/database/artifacts |
| `storage/e2e` | 180,363 | Historical media/validation; obsolete for runtime, preserve |
| `storage/jobs` | 873,172,843 | Historical media/validation; obsolete for runtime, preserve |
| `storage/logs` | 0 | Retain active capture/database/artifacts |
| `storage/pdfs` | 0 | Retain active capture/database/artifacts |
| `storage/phase5-benchmark` | 166,531,235 | Historical media/validation; obsolete for runtime, preserve |
| `storage/phase5-seek-benchmark` | 9,443,974 | Historical media/validation; obsolete for runtime, preserve |
| `storage/phase5-seek-full` | 83,273,049 | Historical media/validation; obsolete for runtime, preserve |
| `storage/phase6` | 820,813,399 | Historical media/validation; obsolete for runtime, preserve |
| `storage/phase6_ui` | 2,174,414 | Historical media/validation; obsolete for runtime, preserve |
| `storage/phase7` | 2,896,244 | Historical media/validation; obsolete for runtime, preserve |
| `storage/phase7-benchmark` | 260,910,304 | Historical media/validation; obsolete for runtime, preserve |

In particular `storage/jobs/videos` contains 873,172,843 bytes (about 833 MiB). No historical
media directory was deleted. Ignored legacy browser-validation scripts/configuration and
credentials under storage are preserved as user data; they are not installed or invoked by
Docker/CI. Their removal requires separate approval where media/credentials would be affected.
No baseline file is missing. Sixteen of 17 baseline PDF hashes are unchanged. The existing
81-frame capture PDF was deliberately regenerated through the extension's existing PDF button
in the live check; its bytes changed, and all 81 embedded JPEGs were checked byte-for-byte
against the preserved source screenshots. The POC database changed only for authorized live
verification/new job and PDF metadata. The backup preserves its pre-restart state. Baseline
media size checks cover all files; baseline hashes were recorded for PDFs/databases, not every
video/frame. No claim of an all-media pre/post cryptographic comparison is made.

## Code and Docker measurements

| Measure | Before | After |
| --- | ---: | ---: |
| Python/TypeScript/TSX/CSS/HTML lines | 35,290 | 19,009 |
| Backend/frontend/extension source/config/test lines including locks | 44,930 | 28,431 |
| Backend Docker image (reported local size) | 1.6 GB | 420 MB |
| Frontend Docker image (reported local size) | 82.2 MB | 82.1 MB |

Line counts include existing untracked POC source, exclude dependencies, caches, dist, runtime
media and test outputs; documentation outside those three directories is excluded. Line counts
are physical lines, not a language-aware executable-statement metric. Image baseline is the
existing `ytlecture2slide-backend:latest` image, not a rebuilt exact pre-change source image;
image sizes are rounded local Docker values, so the reduction is approximate (~74% backend).
The experimental `ytlecture2slide-browser-poc-backend` image (2.89 GB) was left untouched.

## Actual verification results

| Check | Actual result |
| --- | --- |
| Complete backend Pytest | **165 passed**, 22.63 s; 5 PyMuPDF/SWIG deprecation warnings |
| Backend Ruff lint / format | Passed; 68 Python files formatted |
| Backend strict mypy | Passed; 68 source files |
| Extension Vitest | **49 passed**, 7 files |
| Extension ESLint / Prettier / strict TypeScript / production build | Passed |
| Dashboard Vitest | **41 passed**, 9 files |
| Dashboard ESLint / Prettier / strict TypeScript / production build | Passed |
| Frontend Playwright on isolated development servers | **12 passed**, 6.9 s |
| Frontend Playwright against isolated Docker production deployment | **12 passed**, 2.5 s |
| Alembic | Fresh upgrade/head/schema comparison, backup/failure-abort regressions and container `alembic check` passed |
| Docker Compose config | Passed |
| Docker build/start | Both images built; backend/frontend healthy; loopback port 18082; backend readiness 200 |
| Container runtime | Non-root; FFmpeg/Deno absent; PyMuPDF import and SQLite readiness passed |
| Git whitespace check | Passed |
| Existing installation reload | Passed; paired token/session and completed 81-frame job retained |
| Live authorized Canvas capture/upload/PDF | Passed at native 854×480; details below |

Tests exclusively exercising removed processors were removed. Retained generator tests were
adapted to create fixtures with PyMuPDF/stdlib instead of OpenCV/NumPy. Coverage includes
lossless pixels, dimensions, compression modes, chronology/metadata/footer, invalid/corrupt
inputs, cancellation, historical download/ZIP/delete, channel deletion metadata and migrations.
New regressions cover retired route absence, no startup workers/deletion, read-only history,
WAL-aware backups and failed-backup migration abort; extension tests cover native bytes,
stale/moving frames and failure without fallback. No failing retained test was deleted to pass.

Intermediate failures were corrected: unused frontend imports stopped the first Docker build;
removing required `httpx2` stopped capture test collection; initial migration revision inspection
left an implicit transaction, causing missing-table tests until the transaction boundary was
fixed. The final full suite passed afterward. Dependency annotation warnings, dashboard large
bundle advisory and jsdom's navigation-not-implemented diagnostic remain non-fatal. Hosted
GitHub Actions, a separate Ubuntu host and live discovery were not run in this phase.

## Existing capture workflow verification

Used the already-authorized lecture `https://www.youtube.com/watch?v=KJ0OdCpIcZ4` in the
existing regular Chrome profile and existing unpacked extension installation. Reloaded the
rebuilt extension in place; no reinstall, credential rotation, permission expansion or storage
clear. Popup displayed Backend connected, no strategy selector and the completed 81-frame job.
Restarted the identified local POC backend on port 8000 using the cleaned code with its existing
pairing file/database/storage after creating a verified backup. No private credential is recorded.

- Existing job `ba3b04f8-186c-48f8-952a-d408464649b3`: extension PDF POST and GET both returned
  200. Chrome showed the completed 7.6 MB download. Generated file: **81 pages, 7,933,548 bytes**,
  native 854×480 images; every embedded JPEG equals its saved source frame exactly. This
  validates preserved-job generation/access after cleanup; the full 81-frame acquisition was
  already complete before the final backend restart and is not claimed as a new full run.
- New single-frame job `cebc3764-8004-4290-ab4c-e70a440ed8dc`: Canvas captured timestamp **4800**,
  actual time **4800**, **854×480**, seek **16.2 ms**, capture **19.4 ms**. Screenshot PUT,
  completion, PDF POST and PDF GET all returned 200 from the cleaned backend. Job is completed
  with 1/1 scheduled timestamps and zero interventions. PDF is **1 page, 104,338 bytes** and
  preserves the source JPEG bytes exactly. Repeated PDF button actions succeeded; generated
  PDFs/downloads were retained, not purged.

The regular Chrome UI automation host initially took a long time to attach; it subsequently
worked through native app controls. No automated browser-acquisition code was added. No new
full-length lecture capture, fresh live 360p/720p runs, timing benchmark or recovery architecture
was attempted. Automated tests cover retained pause/resume/cancel/outbox/idempotence boundaries;
these were not all repeated manually in this cleanup phase.

## Acceptance status, deferred cleanup and pending work

| Criterion | Status |
| --- | --- |
| Obsolete acquisition/image-processing executable code removed | Satisfied |
| Automatic scheduled execution removed | Satisfied |
| Unused runtime dependencies/configuration/UI removed | Satisfied |
| Existing capture/upload/valid PDF remains operational | Satisfied by live single-frame run and preserved 81-frame PDF |
| Existing PDFs/user data retained | Satisfied within measured checks; intentional existing PDF regeneration documented |
| Builds/startup/Docker deployment | Satisfied locally, including Docker production E2E |
| Applicable regression checks | Passed as recorded |
| Deferred removals documented | Satisfied |

Deferred by the requested phase boundaries: historical schema/indexes/foreign keys and metadata;
IndexedDB image storage, existing extension orchestration/offscreen/watchdog and persisted
strategy tags needed for pending data; physical historical-media/old validation-output removal;
private configuration cleanup by the operator. The dashboard library still represents historical
slide PDFs; capture PDFs remain on their existing authenticated path. Historical states are
shown as recorded and are not automatically rewritten/recovered. These are explicit limitations,
not substitute pipelines. Browser DOM changes, network/access restrictions, deployment HTTPS,
resource monitoring and the POC's PDF write transaction limitations remain.

The review deployment uses the separate Compose project `ytlecture2slide-cleanup`, frontend
`http://127.0.0.1:18082`, and its own named volume. Existing deployment images/volumes were not
replaced. The local POC backend on port 8000 remains running with preserved credentials/storage.

Pending: user acceptance of Phase 8.2A. Do not begin backend assignment, missing-frame recovery,
IndexedDB removal, parallel workers/leases, discovery optimization or final dashboard redesign
without explicit approval.
