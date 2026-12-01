# Changelog

## Fixed — production-only GitHub Actions (2026-12-01)

- Remove standalone push and pull-request triggers from the reusable Quality workflow.
- Retain production push-triggered quality checks and deployment through the Production workflow.
- Ignore pushes to every other branch and pull-request events to avoid unnecessary Actions runs.
- Remove the four pre-push required checks from production ruleset `28448931`, preserving
  deletion/force-push protection and no bypass actors. Quality still gates publication/deployment.

## Added — discovery preferences and include keywords (2026-12-01)

- Add reusable Include/Exclude keyword editors with title-only matching and exclusion precedence.
- Reassess existing video eligibility on save while preserving records, jobs and PDFs.
- Add persisted 1–30-day discovery lookback settings, used by both manual discovery routes.
- Explain missing inclusion matches in the Videos table and processing rejection messages.
- Add backend, frontend and browser regression coverage. No dependencies or schema migrations.

## Release preparation — 2026-12-01

- Review Phase 9.1–9.8 branch history, fallback preservation, security and automated checks.
- Exclude local credential files, screenshots, additional video formats, backups and temporary/build output.
- Record merge gates and verification in `docs/RELEASE_PREPARATION_REPORT.md`; no runtime changes or dependencies.
- Fix confirmed CI setup failures by signing protected E2E pages in through the current login form;
  retain session-expiry assertions against the dedicated login page.
- Align the stream E2E processing action label and clean up its predecessor's queued fixture work
  so later worker claims remain isolated.
- Install FFmpeg in the existing CI integration job for synthetic media tests, matching backend setup.

## Prepared — Phase 9.8 (2026-12-01)

- Target production Docker/Quality integration at linux/amd64; verify native media tools at build.
- Add pull-only versioned GHCR Compose, private production environment template and Nginx LAN gate.
- Add verified offline SQLite/media/configuration bundles and isolated restoration with regression tests.
- Correct existing CI native FFmpeg prerequisite, production test authentication and Docker history seeding.
- Document read-only homelab inventory, drain/backup/rollback procedure, AMD64-only future publishing
  requirements, proposed v0.1.0 release and remaining validation blockers. No production deployment.


## Fixed — stream upload HTTP 413 (2026-12-01)

- Raise the configurable default video upload limit from 512 MiB to 1 GiB in backend settings,
  Compose and the environment example, matching the extension staging budget.
- Document explicit environment overrides and retry steps. Add allocation-free admission boundary
  regressions while preserving integrity validation, quota checks and partial-file cleanup.


## Changed — Phase 9.7 (2026-12-01)

- Remove Canvas acquisition scripts, worker tabs/groups, seek/frame helpers, runtime contracts,
  screenshot-upload/claim/instruction/failure/completion routes and their auth exceptions.
- Remove Canvas queue creation/resume/frame-retry execution; reject new historical Canvas records.
- Keep historical screenshots/PDFs, archive recovery, regeneration, cancellation and pairing/workers.
  Confirmed historical recapture creates stream jobs with original timestamps.
- Drop extension `scripting`, `tabs`, `tabGroups` permissions and the content build; retain stream
  iframe/network grants, OPFS and QUIC behavior. Remove obsolete JPEG upload/batch/tolerance settings.
- Adapt historical fixtures without retired APIs; update authorization inventory and operations.


### Changed — temporary OPFS video staging (2026-12-01)

- Replace the full-video chunk array with sequential OPFS writes and direct closed-File uploads.
- Preserve the shared 1 GiB budget and same-session retries; purge old staging on cold offscreen
  startup and remove files after receipt, cancellation, terminal failure or Clear Connection.
- Report storage failures without RAM fallback. Keep failed deletions reserved, retry cleanup and
  block new acquisitions until resolved; preserve credentials if Clear Connection cleanup fails.
- Keep backend contracts, acquisition/QUIC behavior, pairing and UI layout intact. Add filesystem
  and lifecycle tests plus a manual baseline/OPFS memory acceptance procedure. Actual Chrome
  memory/throughput improvements remain pending user measurements.

### Reliability — Phase 9.6

- Recover durable uploads after expired leases and either publication rename boundary; preserve
  pause/cancel state, revoked-installation restrictions and uncertain recovery bodies.
- Isolate malformed/orphan receipts during startup; defer locked uploads and keep cleanup idempotent.
- Reuse completed full-decode validation after source checksum verification and verified frames
  after interruptions. Exclude downtime from processing attempt timeouts; remove pending PNGs.
- Release obsolete assignment Blobs and upload handlers, weakly cache immutable Blob checksums,
  coalesce slow diagnostic storage writes and bound pending diagnostic bytes.
- Add configurable Docker log rotation without deleting historical media or backups.
- Add synthetic recovery/stability regressions; preserve UI, authentication, acquisition and Canvas.

### Fixed — YouTube thumbnails (2026-11-30)

- Allow HTTPS images from `i.ytimg.com` and `img.youtube.com` in the production Nginx CSP,
  fixing thumbnails blocked by the security header without allowing arbitrary external images.
- Add an offline Playwright regression using the actual configured policy: both thumbnail
  hosts load and an unrelated host is blocked. No dependency or API changes.

### Security — Phase 9.5A (2026-11-30)

- Add dedicated login, protected workspace routes, logout and global expiry/cache cleanup.
- Persist seven-day administrator sessions in SQLite with secret-change invalidation, rotation,
  Strict/HttpOnly cookies, HTTPS Secure cookies, CSRF checks and login throttling.
- Deny API access by default, preserve worker-only installation credentials and administrator CLI
  Bearers, protect all artifacts and disable public API documentation.
- Add trusted hosts, explicit LAN HTTP configuration, Nginx security headers, endpoint inventory
  and authorization regressions. Preserve existing data, environment and extension pairing.

### Changed — compact Processing metrics (2026-11-30)

- Set Processing content to 336px instead of filling remaining space.
- Keep Speed, Elapsed and ETA together on one line; center Processing heading and content.

### Changed — compact Video column (2026-11-30)

- Cap Video at 240px, truncate titles with ellipsis and expose full titles on hover.
- Give Processing remaining space with a 288px minimum; preserve equal cell padding.

### Changed — Videos table spacing (2026-11-30)

- Center PDF heading, controls and empty state. Use equal cell padding and content-sized
  utility columns, with the Video column taking remaining width.

### Changed — Videos table action placement (2026-11-30)

- Place YouTube/details beside thumbnails, logs beside processing status and artifact controls in PDF.
- Keep only applicable processing controls in Actions; preserve confirmations and screenshots without PDFs.
- Reuse existing controls and APIs; no backend or extension changes.

### Changed — browser media retention limit (2026-11-30)

- Increase the shared active-download and retained-media budget from 512 MiB to 1 GiB
  (1,073,741,824 bytes), preserving overflow rejection and existing cleanup behavior.

### Changed — three-column popup header (2026-11-30)

- Place the title, backend connection and worker status/Start–Stop controls in one top row.
- Move active-worker counts, dashboard capacity and the worker-count settings hint to the footer.
- Preserve the four-worker grid and existing behavior.

### Changed — all four workers visible (2026-11-30)

- Widen the extension popup to 760px and arrange worker cards in a two-by-two grid.
- Remove the worker list height cap and scrollbar, compact card spacing and place connection
  settings alongside the header and diagnostics alongside browser storage.
- Preserve full lecture titles, transfer metrics, error messages and status dots.

## Worker status indicator — 2026-11-30

Added a green dot for running workers (active or idle), red for stopped, amber while
starting/stopping and gray for disconnected/stale status. Status text remains available.
No worker lifecycle changes or new dependencies.

### Changed — minimal extension popup (2026-11-30)

- Introduce a compact neutral layout, clear connection indicator and one primary worker action.
- Collapse connection settings after connecting and tuck diagnostics into details.
- Remove the popup About & notices section for personal use.
- Separate worker identifiers, lecture titles, status and readable transfer metrics; preserve
  full titles, errors, unknown progress, keyboard focus and reduced-motion support.
- Keep dashboard-only worker counts and all existing acquisition/backend behavior.

### Fixed — dashboard owns download worker count (2026-11-30)

- Remove the extension popup worker-count selector and redundant capacity summaries.
- Follow dashboard capacity directly, ignoring legacy extension counts; preserve Start/Stop,
  safe draining, connection controls, progress and diagnostic logs.
- Add dashboard settings guidance and improve popup spacing. No new dependencies or API changes.

### Fixed — missing stream duration and recording readiness (2026-11-30)

- Validate player video identity and detect active, upcoming and processing recordings.
- Resolve missing stream duration from another format or fresh video-level duration.
- Add persisted 12-hour readiness checks with bounded backoff and worker release, separate
  from normal retry budgets; display waiting reasons, next check and deadline.
- Keep integrity checks; provide manual retry after expiry and environment/Docker settings.

### Fixed — POC request/session/error alignment (2026-11-30)

- Dispatch native video fetch immediately while background tracking registers asynchronously.
  Bound early request correlation and reject registrations arriving after acquisition cleanup.
- Use the latest valid session until watch metadata is ready; serialize capture with resolver
  lifecycle changes and clean up on cancellation/timeout while metadata remains pending.
- Preserve safe SABR type/code in diagnostics and worker explanations; reject arbitrary messages
  and prevent earlier recovered QUIC errors from describing newer requests.
- Keep 480p/360p-only selection, existing retries, backend contracts and integrity validation.
- Verification and limitations: [alignment report](docs/POC_ALIGNMENT_REPORT.md).

### Fixed — POC segment recovery regression (2026-11-30)

- Restore the POC limit of two SDK retries per failed segment with existing SDK backoff and
  segment bookkeeping. Backend whole-download retries, leases and commands remain authoritative.
- Compose SDK and acquisition abort signals; prevent requests after cancellation.
- Clear stale current worker errors when automatic acquisition retries start; retain history.
- Preserve strict completeness checks and add real-SDK synthetic UMP regression coverage.
- Comparison, verification and live limitations: [POC recovery report](docs/POC_RECOVERY_REPORT.md).

### Fixed — QUIC download diagnostic follow-up (2026-11-30)

- Correlate trusted offscreen media requests with acquisition attempts and capture safe browser
  transport diagnostics, including failures during body reads after HTTP 200.
- Keep backend failure reasons, bounded retries and acquisition strategy unchanged; preserve
  incomplete-download rejection, partial-media cleanup and complete-Blob upload retry.
- Replace per-chunk/reservation trace flooding with one aggregate sample per second and terminal
  counters. Keep lifecycle/failure evidence and existing credential redaction/storage bounds.
- Clarify popup download errors and document a user-operated QUIC-disabled comparison; rebuild
  extension without new permissions/dependencies or backend migration/deployment.
- Automated results and remaining manual acceptance: [QUIC follow-up report](docs/QUIC_DOWNLOAD_REPORT.md).

### Added — Phase 9.5 (2026-11-30)

- Made stream processing the primary dashboard workflow, with transactional individual/bulk queueing,
  exclusions/duplicate/PDF protection, full lifecycle metrics and stage-appropriate controls.
- Separated download workers from backend processing; added persistent GUI processing capacity
  beneath the operator environment ceiling and independent download capacity/sampling settings.
- Restored persistent popup worker selection and Start/Stop controls around existing acquisition;
  Stop drains occupied assignments, while Clear Connection preserves committed backend data.
- Added centred metadata dialogs, compact lazy screenshot navigation/native-fit views and shared
  artifact actions across Videos/Jobs/Library. Standardized HH:MM:SS runtime formatting.
- Preserved legacy history/artifact access, existing indexed stream/video links and all data;
  added storage measurement, session-expiry polling cleanup and synthetic regression/E2E coverage.
- See [actual checks, deployment evidence and manual steps](docs/PHASE9_5_REPORT.md).
  No new dependencies or schema migration. Live Chrome reliability remains user-assisted.

### Added — Phase 9.4 (2026-11-30)

- Native FFprobe/FFmpeg validation/extraction and verified PDF publication, independently limited
  backend processing, retained-source retry and post-success source cleanup. Preserved library and
  archived screenshots. See [Phase 9.4 evidence](docs/PHASE9_4_REPORT.md), including 81-page live-upload output.

### Fixed — Phase 9.3 popup follow-up (2026-11-30)

- Confirmed one user-operated live upload against the backend SHA-256 receipt: 116,724,688 bytes,
  uploaded state, released worker and 0 B retained memory.
- Corrected stale upload-pending footer and finished card stage; rebuilt extension with 214 tests,
  lint, format, types and builds passing. Broader manual recovery/control tests remain pending.

### Added — Phase 9.3 (2026-11-30)

- Added complete-video streaming upload with installation/assignment validation, size/SHA-256
  verification, configurable disk quotas, atomic publication and durable idempotent receipts.
- Integrated direct retained-Blob upload, independent transfer metrics, backend-controlled
  pause/retry without reacquisition, response-loss recovery and prompt memory/worker release.
- Added restart cleanup/reconciliation, receipt verification API/CLI and unbuffered Nginx transfer.
- Preserved existing volumes, database, pairing, Canvas and backend capacity during deployment.
  No schema migration/dependency added. Verified videos stop at `uploaded` and remain preserved.
- Added offline regression coverage and [manual test instructions/report](docs/PHASE9_3_REPORT.md).
  Native Chrome/live YouTube testing remains user-assisted; Phase 9.4 is deferred.

### Added — Phase 9.2 (2026-11-30)

- Restored tested POC single-resolver iframe/SABR path and original framing/mute assets after user
  feedback; removed experimental identity gates. Backend control/completeness/retention remain.
- Added persistent, bounded detailed action/response tracing with correlation, safe redaction,
  Copy Full Logs and Clear Logs; 191 extension tests pass. Live acquisition is still unverified.


- Removed mandatory CLI `--authorized` flag (legacy compatible); exposed structured backend
  conflict reasons. Administrator authentication remains; 27 relevant CLI/stream tests pass.


- Session-timeout follow-up: bound player requests through proven offscreen navigation/frame
  metadata without mandatory content-script handshake; distinguished timeout reasons from
  security challenges and preserved released job cards. 182 extension tests pass; live retest pending.


- Manual-test follow-up: reused POC service-worker watch metadata fetch and popup progress-card/
  copyable-log UI; added safe acquisition phase diagnostics and context-based session registration.
  174 extension tests pass; successful live acquisition remains unverified.


- Integrated existing POC video-only SABR acquisition into backend-controlled extension workers;
  hidden offscreen execution, 480p/360p selection, scoped bounded retention and integrity checks.
- Replaced popup processing controls with connection/status/progress/logs; shared existing pairing.
- Added authenticated stream operator CLI, focused lifecycle/media tests and Phase 9.2 report.
- Corrected retained-media Resume acknowledgment to remain downloaded until upload starts.
- Deployed backend on existing port 8080 after verified database backup; live Chrome acceptance
  awaits user testing. Upload, extraction, stream dashboard and Canvas removal remain deferred.

### Added — Phase 9.1 (2026-11-30)

- Backend-controlled stream lifecycle, durable queue start/pause and atomic individual/bulk controls.
- Reused capture pairing/authentication, job/worker storage, capacity, leases and generations;
  preserved Canvas queries/payloads with an additive processing-mode migration and verified backup.
- Separate validated download/upload progress, sampled writes, command acknowledgments/invalidation,
  backend retry budgets/backoff, retained-media affinity and restart/expired-lease recovery.
- Internal durable-receipt boundary; worker reports cannot authorize uploaded/completed states.
- Simulated-worker regressions and architecture/requirements/API documentation. No dependencies,
  media engine/transfer executor, UI change or live Chrome integration. See Phase 9.1 report.



### Fixed / checkpointed — Manual acceptance (2026-11-30)

- Constrained shared metadata popovers to viewport space with scrolling and bilingual wrapping.
- Added bounded worker-only native chat closing, explicit saved/authenticated connection states,
  safe local connection clearing and independently persisted 1–4 worker preference.
- Removed duplicate cancelled-row capture actions; standardized action icons and shared link styles.
- Added backend-confirmed cancellation/failure cleanup, protected retained-tab reconciliation,
  and same-assignment read-only terminal instructions without extending mutation leases.
- Added bounded muted playback recovery for a live-confirmed paused decoded-frame stall,
  preserved strict decoded proof, removed the arbitrary quality nudge and guarded tab startup.
- Checks: 213 backend, 55 frontend, 123 extension tests; 13+1 local and 14 Docker E2E passed.
  Deployment at 8080 preserves the existing volume/pairing and all 95 original media hashes.
- **Incomplete:** fresh background startup and missing-marker/non-normal-window cleanup. Two
  controlled captures/PDFs succeeded; the final fresh-tab run failed. Workers are stopped at
  the user's remaining-budget checkpoint. See `docs/MANUAL_TESTING_BUGFIX_REPORT.md`.


### Changed — Phase 8.2F (2026-11-30)

- Added verified manual screenshot retention, storage statistics/dry run/dashboard controls,
  interruption-safe archive markers and exact JPEG recovery from PDFs; automatic deletion stays
  disabled. Protected preview snapshots prevent races with concurrent cleanup.
- Added cached all-upload (`*`) playlist discovery, batched unknown metadata, preserved normal
  keyword/live/upcoming behavior, persistent app HTTP client, per-run quota deltas and validated
  API response shapes. No discovery scheduler or live discovery experiment.
- Added bounded file-identity JPEG verification caching, indexed active counts, composite query
  indexes, SQLite WAL/FULL/busy-timeout settings and durable PDF/directory publication.
- Defaulted extension slots to one, bounded in-flight heartbeats and pruned server session/limiter
  state. Separated normal pairing polling from stricter creation/login rate limits; rejected
  unsafe PDF symlinks and retained five-failure secret lockout.
- Expanded backend, extension, dashboard and fixture E2E regressions; added repeatable simulated
  worker and 300/500-page PDF benchmarks, operations guide and manual Chrome acceptance checklist.
  Actual results, source/image sizes and deployment status are in `docs/PHASE8_2F_REPORT.md`.
- Manual Chrome acceptance remains deferred; capacity stays 1 and production readiness is pending.
  No dependency, Chrome permission, historical-media deletion or commit/push/merge was added.

Record actual changes to ytLecture2slide here. Maintain a chronological development history. Do not record proposed work as implemented or claim tests that were not executed.

## [Unreleased]

### Checkpoint — Phase 8.2D paused by user (2026-11-29)

- Preserve collapse during additions/retries; avoid unnecessary regrouping. Retain uncertain
  ownership records and fail startup safely instead of creating replacement tabs after restart.
- Reuse the initial validated frame and wait past queued stale callbacks within the original
  deadline. Remove the unverified playback experiment; paused decoded proof remains required.
- Verify final extension: 81 tests, lint, types, formatting and build pass. Recheck all 255
  original hashes unchanged. No dependencies, migrations or backend contracts added.
- Record bounded 1/2/4 observations (17/15/7 frames; no completed lecture/PDF), backend
  restart/recreation preservation, Chrome ownership failure, cancellation and tab-close evidence.
  Full acceptance remains incomplete. Earlier current-status statements below are historical.
- Stop workers, restore concurrency 1, verify no queued/active jobs and retain artifacts/tabs.
  No commit/push/merge or Phase 8.2F. See docs/PHASE8_2D_STABILIZATION_REPORT.md.

### Changed — Phase 8.2D worker lifecycle (2026-11-29)

- Add native blue Lecture Capture grouping, serialized creation, persistent tab-session ownership
  and safe group recovery. Preserve collapse/focus and unrelated tabs. Add `tabGroups`, remove
  unused `activeTab`; no dependencies or backend contracts changed.
- Initialize decoded playback at zero for new jobs or first missing backend timestamp on resume.
  Close completed owned tabs after backend screenshot acknowledgment, independently of PDFs;
  preserve intervention tabs and distinguish intentional closure from worker failure.
- Complete separate 45-frame/45-page jjs recapture and independent foreground reference. All 19
  suspect positions match pixels exactly; corrected hashes are 45 unique versus original 27.
  Verify 255 original JPEG/PDF file hashes unchanged.
- Verify 186 backend, 75 extension and 49 frontend tests; 13 local and 13 Docker E2E; lint/types,
  builds, migrations and Compose checks pass. Retain capacity 1: unattended background startup
  failed, live benchmarks/recovery are incomplete and Chrome window control became unavailable.
- Keep three intermediate duplicate test groups pending approval after automatic review rejected
  synced deletion across devices. No cleanup bypass, original deletion, commit or Phase 8.2F.
  Current evidence and pending work: docs/PHASE8_2D_STABILIZATION_REPORT.md.

### Fixed — Phase 8.2D acceptance stabilization (2026-11-29)

- Persist bounded startup failure count/backoff and skip delayed claims; explicit resume resets
  budget. Share timestamp/startup backoff calculation; remove extension preparation retry loops.
- Require decoded callback media-time proof in all tabs; remove unsafe background seeked/yield
  shortcut. Missing callbacks fail safely; live background throughput remains unverified.
- Add confirmed separate-job recapture through existing dashboard/API, preserving original
  artifacts and saved job-row schedules. Restore invalid-resolution regression coverage.
- Inspect original four PDFs: 251 pages preserve JPEG bytes and chronological labels. Original
  jjs has 19 identical frames spanning 1560–2640s; fresh foreground near 1920s shows a different
  question. Exact timestamp recapture and complete live acceptance remain pending.
- Keep production capacity 1; no new dependency, permission, schema migration or Phase 8.2F.
  Actual test evidence and remaining work: docs/PHASE8_2D_STABILIZATION_REPORT.md.


### Fixed — Single dashboard deployment (2026-11-29)

- Upgraded the original port 8080 stack with its existing runtime configuration and volume;
  stopped temporary 18083/18082 stacks without deleting their volumes.
- Created and integrity-checked a SQLite backup; verified unchanged pairing credentials,
  63 video records, historical PDF metadata and all three existing PDF file hashes.
- Clarified that dashboard and extension use the same 8080 URL, and administrator sign-in
  is separate from the existing extension pairing. No application logic or dependencies changed.


### Changed — Phase 8.2E dashboard integration (2026-11-29)

- Added backend capture statistics and bounded searchable job summaries, batch video summaries,
  worker metadata/independent heartbeat status and paginated authenticated screenshot access.
- Replaced legacy Jobs UI with capture controls; added video selection, individual/bulk queue,
  pause/resume/cancel/retry and one-image native screenshot navigation with keyboard controls.
- Unified historical/capture PDF listing without rewriting historical rows; added mixed ZIPs,
  capture preview/download, regeneration/deletion and automatic library refresh.
- Persisted GUI capture capacity/interval settings without changing existing schedules; extended
  HttpOnly administrator sessions with explicit cookie-mutation CSRF protection and PDF access.
- Removed retired frontend pipeline client and unused progress component. No dependencies added.
- Fixed completion diagnosis rollback, stale worker visibility, PDF regeneration cancellation
  and long-filename action clipping. Previous PDF survives cancelled regeneration.
- Actual checks and outstanding live Chrome acceptance are recorded in `docs/PHASE8_2E_REPORT.md`.
  No Phase 8.2F work, commit, push or merge.

### Added / Changed / Removed — Simplified Chrome Extension Pairing & Stabilization (2026-11-29)

- **Dashboard-Based Extension Pairing & Admin Sessions**: Replaced manual `CAPTURE_PAIRING_KEY`
  entry and `POST /api/v1/capture/register` with a one-click **Connect to Dashboard** flow:
  - Backend: Added `capture_pairing_requests` and `capture_installations` lifecycle columns
    (Alembic revision `f1a2b3c4d5e6`), 5-minute single-use pairing requests with SHA-256-hashed
    verification secrets, rate-limited polling, server-side `HttpOnly` admin sessions
    (`/api/v1/capture/admin/session`), and extension approve/reject/revoke endpoints.
  - Frontend: Added **Connected Extensions** section under Settings
    (`frontend/src/features/settings/connected-extensions-section.tsx`) for admin sign-in,
    pending request approval/rejection, active worker/heartbeat visibility, and connection
    revocation.
  - Extension: Removed manual pairing-key inputs and file upload from `popup.html`/`popup.ts`;
    added **Connect to Dashboard** button and background polling in `worker.ts` (never placing
    secrets or tokens in URLs).
  - Config: Removed `CAPTURE_PAIRING_KEY` from `Settings`, `.env.example`, and
    `docker-compose.yml` while preserving existing valid `capture_installations` tokens.
- **Alembic & Background-Tab Stabilization (8.2D)**: Added forward migration `e1a2b3c4d5e6`
  dropping retired `apscheduler_jobs` and orphaned `_alembic_tmp_videos` so local and Docker
  `alembic check` pass; fixed background-tab `seek()` in `content.ts` (`seeked` event when
  `hidden`) and per-job abort isolation + video-readiness polling + `autoDiscardable: false` in
  `worker.ts`.

### Added / Changed / Removed — Phase 8.2C & 8.2D (2026-11-29)

- **Removed IndexedDB & Extension-Side Orchestration (8.2C)**: Removed `persistence.ts`,
  `offscreen.ts`, `offscreen.html`, `jobs.ts`, `state.ts`, `controller.ts`, `browser.ts`, and
  `fake-indexeddb`; simplified the Chrome extension into a lightweight capture worker uploading
  JPEG quality 85 bytes directly to `/api/v1/capture/*` with only one unacknowledged image in
  memory per worker.
- **Removed Legacy POC API (8.2C)**: Removed `/api/v1/capture-poc/*` endpoints, `PocCaptureJobView`,
  `PocCaptureStatus`, `to_poc_status`/`from_poc_status`, `CaptureUpdate`, and `create`/`update`
  compatibility methods while preserving existing credentials, jobs, screenshots, and PDFs.
- **Secured Management Endpoints (8.2C)**: Added `CAPTURE_ADMIN_TOKEN` (distinct from
  `CAPTURE_PAIRING_KEY` and installation worker tokens), `Origin`/`Referer` cross-origin CSRF
  protection, production HTTPS enforcement for remote origins, and per-IP sliding-window rate
  limiting on `POST /api/v1/capture/register`.
- **Non-Blocking PDF Generation (8.2C)**: Moved lossless PyMuPDF generation onto a dedicated
  single-worker `ThreadPoolExecutor` (`CAPTURE_PDF_CONCURRENT_LIMIT=1`) so `/complete` releases
  capture workers immediately, prevents duplicate PDF generation, and automatically resumes
  interrupted `generating_pdf` jobs on startup without recapturing frames.
- **Four Parallel Chrome Workers & Recovery Verification (8.2D)**: Implemented 1–4 independent
  Chrome worker tab loops (`worker-1`..`worker-4`) with background-tab `rAF` throttling
  mitigation in `content.ts`, verified Docker backend restart and container recreation recovery
  with active jobs, and recorded 300/500-frame PDF and 1/2/4-worker benchmarks in
  `docs/PHASE8_2C_REPORT.md` and `docs/PHASE8_2D_REPORT.md`.

### Added / Changed — Phase 8.2B (2026-11-29)

- Added Alembic revision `d9e2f3a4b5c6` extending `capture_jobs` (nullable `owner_id`/`request_id`,
  `video_id`, `youtube_video_id`, `status`, worker assignment/lease columns) and creating
  `capture_workers` and `capture_frame_retries` while preserving and backfilling existing jobs.
- Added backend-controlled capture orchestration under `/api/v1/capture/*`: individual and bulk
  job queueing with exclusion/duplicate/valid-PDF checks, deterministic schedule generation,
  atomic worker registration/claim/heartbeat/lease recovery, missing-frame detection and bounded
  instruction batches, centralized per-timestamp exponential-backoff retries and intervention
  classification, pause/resume/cancel/retry-frames controls, automatic lossless PDF generation on
  completion, and startup recovery.
- Retained `/api/v1/capture-poc/*` as a temporary compatibility adapter for the Phase 8.1A
  extension until Phase 8.2C.
- Recorded verification results and known limitations in `docs/PHASE8_2B_REPORT.md`.

### Removed / Changed — Phase 8.2A (2026-11-29)

- Removed legacy download/FFmpeg/OpenCV image-processing services, executors, lifecycle
  recovery, scheduling, corresponding endpoints, UI controls, configuration and dependencies.
- Restricted new/resumed extension capture to Canvas; removed experimental tab/visible
  capture and selection/fallback. Preserved IndexedDB recovery, pairing and capture contracts.
- Kept historical PDF Library/download/ZIP behavior and read-only processing history without
  invoking removed slide services. Retained migration history/schema and all historical media.
- Added verified SQLite backups before pending schema migration; failure aborts migration.
- Updated Docker/CI, current product/architecture/setup docs and phase report. No new runtime
  dependency, future worker architecture, commit, push or merge. Actual verification and
  limitations are recorded in `docs/PHASE8_2A_REPORT.md`.


### Added — Phase 8 Automated Pipeline, Scheduling and Storage Cleanup (2026-11-27)

- **Phase 8 Stabilization (2026-11-27)**:
  - **YouTube Download Diagnostics & Retry Separation**: Added sanitized `yt-dlp` error logging (`_sanitize_ytdlp_message`, redacting signed URLs) and distinct classification for HTTP 429 rate limits, temporary network errors, HTTP 403/JavaScript challenges, authentication/bot-verification requirements, and unavailable/private videos in `backend/app/infrastructure/ytdlp_downloader.py`. Added `VideoDownloadService.is_failure_retryable` (`backend/app/services/downloader.py`) so `PipelineOrchestrator` (`backend/app/services/pipeline.py`) does not retry permanent or already-exhausted download failures.
  - **Restart Recovery Future Attachment**: Fixed `PipelineOrchestrator` shutdown handling and stage execution so startup recovery preserves `"running"` per-video state on shutdown and attaches to already-recovering `Future`s in `VideoDownloadService`, `ExtractionService`, `SlideService`, and `PdfService` instead of failing with conflict errors.
  - **Verified**: Backend `275 passed, 0 skipped` (Pytest), Ruff format/lint (`87` files), strict `mypy` (`87` files), Alembic `check`; Frontend `61 passed` (`13` Vitest files), Prettier, ESLint, `tsc -b`, Vite build; `15` local and `15` Docker Playwright E2E tests; JPEG 85 (`compact`) 86-page real-lecture PDF verification (`19,202,684` bytes, `1280×720` JPEG, Bengali/English/annotation readability confirmed); Docker graceful (`SIGTERM`) and abrupt (`SIGKILL`) restart recovery; idempotent cleanup safety and `03:00` IST scheduler persistence across `docker compose up -d --force-recreate --wait`. Live 3-channel YouTube pipeline runs were blocked at acquisition by YouTube's unauthenticated bot-verification gate (`Sign in to confirm you’re not a bot`) at `10:12Z` (documented in `docs/PHASE8_REPORT.md`).

- **Automated Pipeline Orchestrator**: Added `backend/app/domain/pipeline.py`, `PipelineRunRecord` and `PipelineRunVideoRecord` (Alembic revision `b2c3d4e5f6a7`), `PipelineRepository` (`backend/app/repositories/pipeline.py`), and `PipelineOrchestrator` (`backend/app/services/pipeline.py`) coordinating discovery, eligibility evaluation, download, frame extraction, slide processing, PDF generation, PDF validation, and intermediate cleanup. Reuses valid completed outputs, skips videos with valid PDFs unless `reprocess_existing=True`, rechecks exclusion rules before every stage, isolates per-video failures, enforces disk-space thresholds, and supports cancellation, bounded retries, and startup recovery.
- **Persistent Daily Scheduler**: Added `apscheduler>=3.10,<4` (`apscheduler==3.11.3`) and `PipelineSchedulerService` (`backend/app/services/scheduler.py`) backed by `SQLAlchemyJobStore` and timezone-aware `CronTrigger` (default `03:00` `Asia/Kolkata`, `coalesce=True`, `max_instances=1`, `misfire_grace_time=3600`).
- **Validated Intermediate Cleanup**: Added `PipelineCleanupService` (`backend/app/services/pipeline_cleanup.py`) and explicit `cleaned` status (`DownloadStatus.CLEANED`, `ExtractionStatus.CLEANED`, `SlideState.status="cleaned"`, `videos.intermediates_cleaned`, `videos.intermediates_cleaned_at`) removing downloaded source videos, frames, and processed slides only after PyMuPDF validation succeeds while preserving PDFs, metadata, statistics, and logs.
- **Pipeline & Settings API/UI**: Added `/api/v1/pipeline/*` (`backend/app/api/pipeline.py`), `GET`/`PUT /api/v1/settings/pipeline` (`backend/app/api/settings.py`), `ProcessingJobsPage` (`/jobs`, `frontend/src/features/jobs/processing-jobs-page.tsx`), **Automation, Processing & Storage** settings (`frontend/src/features/settings/settings-page.tsx`, `Switch`), and `Process All Stages` bulk action (`frontend/src/features/videos/unified-bulk-toolbar.tsx`).
- **Verified**: Backend `272 passed, 0 skipped` (Pytest, including updated full-frame Phase 6 fixture with JPEG 85 readability check), Ruff lint/format, strict `mypy` (`87` files), Alembic `b2c3d4e5f6a7 (head)`; Frontend `61 passed` (`13` Vitest files), Prettier, ESLint, `tsc -b`, Vite build; `15` local and `15` Docker Playwright E2E tests; Docker live discovery (`3` channels, `31` videos found), Docker pipeline cleanup (`1,404` files / `3,084,433,324` bytes reclaimed), temporary scheduled trigger verification + `03:00` IST restore, and container recreation persistence. See `docs/PHASE8_REPORT.md`.

### Changed — Phase 7 Compact Table Details Popover (2026-11-27)

- **Reusable `Popover` & `DetailsPopover` Components**: Added `@radix-ui/react-popover` and shadcn/ui `Popover` (`frontend/src/components/ui/popover.tsx`, `Portal`-rendered with viewport collision handling) plus `DetailsPopover` (`frontend/src/components/shared/details-popover.tsx`) featuring a 32 × 32 px icon-only info trigger, `"View details"` tooltip, outside-click/Escape dismissal, keyboard navigation, and compact key-value + warning layout that never alters table row height.
- **Compact Pipeline Columns**: Replaced the inline `Details`/`Hide details` toggle in `SlideControls` (`frontend/src/features/videos/slide-controls.tsx`) with `DetailsPopover` (showing only status, output slide count, and single-row icon actions) and applied `DetailsPopover` consistently across Download (`frontend/src/features/videos/videos-page.tsx`), Frames (`frontend/src/features/videos/extraction-controls.tsx`), Slides, and PDF (`frontend/src/features/videos/pdf-controls.tsx`) columns.

### Changed — Pre-Phase 8 UI & PDF Compression Refinements (2026-11-27)

- **Compact Icon-Only Table Actions**: Added `size="icon"` (`h-8 w-8`, 32 × 32 px) to `Button` (`frontend/src/components/ui/button.tsx`) and replaced text-based action buttons across the Videos table (`videos-page.tsx`, `extraction-controls.tsx`, `slide-controls.tsx`, `pdf-controls.tsx`), Channels table (`channels-page.tsx`), and PDF Library table (`pdf-library-page.tsx`) with single-row icon-only buttons carrying descriptive tooltips, accessible `aria-label`s, and confirmation dialogs for destructive actions.
- **Default PDF Compression (`compact`, JPEG 85)**: Set `compact` (JPEG quality 85 at original screenshot resolution) as the default compression mode in `PdfConfig`, `PdfState`, `PdfLibraryItem`, `PdfGenerationResult`, `_parse_compression`, `.env.example`, and frontend Zod schemas; added Alembic revision `a1b2c3d4e5f6` to update persisted `pdf_generation_settings` from `"lossless"` to `"compact"` without modifying existing generated PDFs. Removed compression dropdowns from `PdfControls` and `SettingsPage` while retaining internal/API compression support for backward compatibility.
- **Table Cleanup & Channel Labels**: Reduced table row padding (`py-1.5`) while preserving status badges and processing statistics, and updated `videos-page.tsx` + `videoSchema` (`frontend/src/services/videos.ts`) to display preserved `video.channel_name` or `"Unknown Channel"` fallback instead of `"Deleted channel"`.

### Changed — Phase 7 Stabilization and PDF Optimization (2026-11-27)

- **Configurable PDF Compression**: Added `PdfCompressionMode` (`lossless` PNG default, `maximum_quality` JPEG 95, `high_quality` JPEG 90, `compact` JPEG 85) in `backend/app/domain/pdfs.py` and single-pass JPEG encoding from source PNGs in `PyMuPdfGenerator` (`backend/app/infrastructure/pdf_generator.py`), preserving original resolution and aspect ratio and recording `compression=<mode>` in PDF metadata.
- **Persistent PDF Settings & Override UI**: Added `GET`/`PUT /api/v1/settings/pdf` (`backend/app/api/settings.py`, `SettingsRepository`), compact **PDF Generation** settings section in `SettingsPage` (`frontend/src/features/settings/settings-page.tsx`), and per-generation compression override & compression badge in `PdfControls` (`frontend/src/features/videos/pdf-controls.tsx`).
- **Channel Metadata Preservation**: Added `videos.channel_name` and `videos.youtube_channel_id` via Alembic revision `f6a7b8c9d0e1` with safe backfill for linked videos, snapshotting in `ChannelRepository.update`/`delete` and `VideoRepository.create_or_skip`, and explicit `"Unknown Channel"` fallback (replacing `"Deleted channel"`) in `PdfRepository` and `PdfService`.
- **Verified**: 4-mode benchmark across 3 channels (`BSSEI Competitive vqYNwaqFPJM`, `TWS Academy 3jqcXCkRUDI`, `VSCE Academy 3S2vx41zkgY`) with visual inspection of Bengali/English text; `high_quality` (JPEG 90) recommended (~62–80% size reduction with sharp text; `lossless` retained as default). Backend `263 passed, 1 skipped` (Pytest), Ruff lint/format, strict `mypy`, Alembic `f6a7b8c9d0e1 (head)`; Frontend `56 passed` (`11` Vitest files), ESLint, Prettier, `tsc -b`, Vite build; `14` local and `14` Docker Playwright E2E tests; Docker API/ZIP/preview/settings verification. See `docs/PHASE7_REPORT.md`.

### Added — Phase 7 PDF Generation and PDF Library (2026-11-27)

- **Reusable PDF Generation Module**: Added `pymupdf` (`1.28.2`), `backend/app/domain/pdfs.py`, and `backend/app/infrastructure/pdf_generator.py` (`PyMuPdfGenerator`, `validate_pdf_file`, `build_pdf_filename`, `format_timestamp`) with no dependency on FastAPI, SQLite, YouTube, or React. Generates one landscape PDF per video (or arbitrary local image collection) at original resolution with lossless image embedding, `Timestamp: HH:MM:SS` and `Page N / M` in a dedicated footer strip outside the screenshot area, video title/channel/source URL metadata, temporary-file validation, and atomic publication.
- **Database, Service, and API**: Added `pdf_generations` table (Alembic revision `e5f6a7b8c9d0`), `PdfRepository` (`backend/app/repositories/pdfs.py`), `PdfService` (`backend/app/services/pdfs.py`), and `backend/app/api/pdfs.py` (`/api/v1/videos/{id}/pdf*` and `/api/v1/pdfs*` including list/search/filter/sort/pagination, inline preview, individual download, and disk-streamed bulk ZIP download). Enforces video exclusion rules on new generation/retry/bulk jobs, preserves previous PDFs on failed regeneration, supports cancellation and startup recovery, and keeps source videos, extracted frames, and processed slides intact.
- **Frontend Videos & PDF Library**: Extended `UnifiedBulkToolbar` (`→ Generate PDF (N)`), added `PdfControls` column on the Videos page, and implemented `PdfLibraryPage` (`/library`) and `PdfPreviewModal` using shared UI components.
- **Verified**: Backend `259 passed, 1 skipped` (Pytest), Ruff lint/format, strict `mypy` (`77` files), Alembic `e5f6a7b8c9d0 (head)`; Frontend `55 passed` (`11` Vitest files), Prettier, ESLint, `tsc -b`, Vite build; `14` local and `14` Docker Playwright E2E tests; real-world Docker PDF generation (`vqYNwaqFPJM`, 77 pages, 92,008,735 bytes, lossless 1280×720), exclusion enforcement (`PbdheRRcLLg`, 409), ZIP download, visual inspection of rendered PDF pages, and SHA-256 persistence across `docker compose up -d --force-recreate --wait`. See `docs/PHASE7_REPORT.md`.

### Changed — Phase 6 Final UI and Workflow Refinement (2026-11-27)

- **Slide Comparison Modal & Shared Modal Sizes**: Enhanced `Modal` (`frontend/src/components/ui/modal.tsx`) with `sm`, `md`, `lg`, `xl`, and `fullscreen` (`95vw × 95vh`) variants and focus restoration; applied `size="fullscreen"` to `SlidePreview` and `size="xl"` to `FramePreview`. Redesigned `SlidePreview` (`frontend/src/features/videos/slide-preview.tsx`) to show one slide at a time, display side-by-side Original vs Processed when different or one large image when identical, remove crop/mask panels, format timestamps as `HH:MM:SS`, support Previous/Next, Left/Right arrow keys, and direct slide-number jump, and move diagnostics into collapsed details.
- **Collapsible Sidebar**: Extracted `AppSidebar` (`frontend/src/components/shared/app-sidebar.tsx`) with `220px` expanded / `60px` collapsed modes, `localStorage` persistence (`ytl2s.sidebar.collapsed`), accessible tooltips, active route highlighting, and hiding the `"Local by design"` footer when collapsed.
- **Full-Frame Slide Processing (Removed Cropping)**: Disabled automatic/perspective/profile cropping in `SlideProcessor` (`backend/app/services/imaging/pipeline.py`, `board.py`) and `SlideService` (`backend/app/services/slides.py`) so all new and reprocessed jobs process full original video frames with `reliability="full_frame"` and `fallback=False`; removed crop controls from `SlideControls` and `ChannelsPage` (`channel-board-profile-modal.tsx` deleted). Retained `channel_board_profiles` table for backward compatibility without destructive migrations.
- **Configurable Video Exclusion Keywords**: Added `app_settings` table and `videos.is_excluded` / `videos.matched_exclusion_keywords` columns (Alembic revision `d4e5f6a7b8c9`), Unicode-aware NFC/case-insensitive/word-boundary matching (`backend/app/domain/exclusion.py`, `backend/app/services/exclusion.py`) supporting English and Bengali, `GET`/`PUT /api/v1/settings/exclusion-keywords` (`backend/app/api/settings.py`), automatic classification on discovery and reevaluation on keyword updates, backend enforcement across downloads/extractions/slides/bulk/recovery, Settings page `"Exclude Keywords"` UI (`frontend/src/features/settings/settings-page.tsx`), and Videos page excluded row styling, badge, eligibility filter (`All` / `Eligible` / `Excluded`), summary counts, and bulk-toolbar exclusion.
- **Verified**: Backend `252 passed, 1 skipped` (Pytest), Ruff format (`70` files), Ruff lint, strict `mypy` (`61` files); Frontend `52 passed` (`9` Vitest files), Prettier, ESLint, `tsc -b`, Vite build; `13` Playwright E2E tests passed both locally and against Docker Compose (`http://127.0.0.1:8080`), Alembic at `d4e5f6a7b8c9 (head)`, and exclusion settings persistence verified across `docker compose up -d --force-recreate`.

### Changed — Phase 6 UI Refinement and Workflow Simplification (2026-11-27)

- Removed global `max-w-5xl` container restriction and reduced excessive padding/margins across `app.tsx`, `dashboard.tsx`, `channels-page.tsx`, and `videos-page.tsx` to utilize full desktop content width.
- Created reusable shared UI components in `frontend/src/components/ui/select.tsx` and `frontend/src/components/shared/` (`PageContainer`, `PageHeader`, `StatCard`, `StatusBadge`, `ActionButton`, `ProgressIndicator`, `NotificationAlert`, `ConfirmDialog`, `DataTable`, `FilterToolbar`, `BulkActionToolbar`).
- Refined Channels page: replaced raw channel URLs and internal YouTube IDs in the table with compact `Visit channel` and `Watch video` links, kept row actions on a single horizontal row on desktop, and wired the Status filter to the shared `Select` component.
- Refined Videos page: ordered layout (`PageHeader` → `StatCard` summary → `FilterToolbar` → `UnifiedBulkToolbar` → `DataTable` → pagination), replaced oversized discovery banner with dismissible expandable `NotificationAlert`, removed misleading overall `Pending` badge from the Slides column, and compacted `ExtractionControls` and `SlideControls` (expandable details, compact action row).
- Consolidated separate bulk toolbars into `UnifiedBulkToolbar` (`Download → Extract Frames → Process Slides`) with per-action eligibility counts, disabled states, mixed-selection filtering, video-title-based feedback, and singular/plural wording.
- Removed mandatory "Manual review required" UI wording in `SlideControls` and `SlidePreview`, replacing it with non-blocking informational "Potentially obstructed" diagnostics while automatically retaining uncertain and partially obstructed screenshots.
- Verified with `47` frontend Vitest tests (`8` files), ESLint (0 errors, 0 warnings), Prettier, `tsc -b`, Vite build, `247` backend Pytest tests (1 opt-in real-data test skipped), Ruff lint, strict `mypy` (`64` files), and `12` Playwright E2E tests locally and against Docker Compose (`1280`, `1440`, `1920` viewports).

### Changed — Phase 6 Final Stabilization (2026-11-27)

- Removed bounding-box inflation in `obstruction.py` (`large_components`) with `mask_dilation_pixels=20` and made `reconstruct()` filter to compatible observations (`fusion_max_residual=0.0008`).
- Distributed `sample_timestamps()` across segment interiors, prioritized moderately obstructed segments (`<= 0.25`) in `_run_adaptive_sampling()`, and implemented two-stage low-res/full-res `_scan_missed_transitions()`.
- Added `SlideService.assert_no_published_slides` delete guard on `ExtractionService.delete()` (`409 Conflict`) to protect immutable frame references.
- Added `ChannelBoardProfileModal` on the frontend Channels page for viewing, saving/updating, and deleting per-channel crop profiles.
- Verified across 3 channels (`BSSEI Competitive`, `TWS Academy`, `VSCE Academy` validation), `248` backend tests (with `PHASE6_REAL_DATA`), `40` frontend tests, `11` Docker Playwright tests, and Docker restart/recreation persistence. See `docs/PHASE6_REPORT.md`.

### Documentation

- Defined the initial product requirements, proposed modular architecture and ten-phase development roadmap.
- Recorded the planned workflow for scheduled discovery, authorized video acquisition, frame processing and PDF export.

### Added — Phase 1 (2026-11-26)

- Python 3.12/uv FastAPI factory, validated settings, explicit CORS, versioned health/readiness API, consistent errors and structured rotating logs.
- SQLAlchemy SQLite engine/session lifecycle, Alembic environment and safe storage directory initialization without feature models.
- React/Vite strict TypeScript shell, responsive navigation, real health query, typed Zod API client and shared states; future sections explicitly unavailable.
- Tailwind v4 and shadcn component configuration, reusable Button, React Router and TanStack Query.
- Locked backend/frontend dependencies, quality tools, backend/frontend/browser tests and GitHub Actions checks.
- Non-root backend/frontend Docker images, FFmpeg/FFprobe installation, Nginx proxy, health checks and persistent Compose volume.

### Verification — Phase 1

- Backend: 20 tests pass; Ruff lint/format and mypy pass; Alembic upgrade/check pass.
- Frontend: 11 tests pass; ESLint, Prettier, strict TypeScript and production build pass.
- Playwright: two integration scenarios pass against local development and again against Docker production hosting; desktop/mobile screenshots inspected.
- Docker: both images built, both containers healthy/non-root, API proxy and SPA refresh verified, FFmpeg/FFprobe available, SQLite/files survive forced container recreation.
- Hosted GitHub Actions has not been run; its configured checks were exercised locally. Full evidence and dependency build warnings are in the Phase 1 report.

### Documentation — Phase 1

- Added actual local/Docker commands, configuration and API contracts to README; recorded scope overlap and implementation decisions in ARCHITECTURE.
- Detailed acceptance evidence and remaining limitations are maintained in docs/PHASE1_REPORT.md. Phase 2 has not started.

### Added — Phase 2 (2026-11-27)

- `ChannelRecord` SQLAlchemy model and Alembic migration (`channels` table with unique normalized `channel_url` and nullable unique `youtube_channel_id`, search indexes, UTC timestamps).
- Channel domain validation/normalization (`backend/app/domain/channels.py`), repository (`backend/app/repositories/channels.py`), service (`backend/app/services/channels.py`), and `/api/v1/channels` API routes (`backend/app/api/channels.py`).
- Configurable `DEFAULT_SEARCH_KEYWORD` setting (default `IDO`), sanitized validation error formatting, `python-multipart` for CSV upload, and container startup migration execution (`alembic upgrade head`).
- Frontend Channels page (`frontend/src/features/channels/`) with summary cards, table, search/status filtering, pagination, Add/Edit/Delete confirmation modals, CSV import/export/template download, and TanStack Query cache invalidation.

### Verification — Phase 2

- Backend: 49 tests pass (29 Phase 2 channel tests + 20 Phase 1 regression tests); Ruff lint/format, strict mypy (25 files), and Alembic upgrade/check pass.
- Frontend: 16 tests pass across 3 Vitest files; ESLint, Prettier, strict TypeScript, and Vite production build pass.
- Playwright: 3 E2E scenarios (`foundation.spec.ts` and `channels.spec.ts`) pass against local development servers and again against Docker Compose production hosting.
- Docker: images rebuilt, containers healthy, `/channels` SPA refresh verified, `alembic check` clean, and Bengali channel persistence verified across forced container recreation (`docker compose up --force-recreate --wait`).

### Documentation — Phase 2

- Updated `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `.env.example`, and created `docs/PHASE2_REPORT.md` with full verification evidence.

### Added — Phase 3 (2026-11-27)

- `VideoRecord` SQLAlchemy model and Alembic migration (`videos` table with unique `youtube_video_id`, nullable `channel_id` FK with `ON DELETE SET NULL`, and search/filter indexes).
- Domain types and exceptions (`backend/app/domain/videos.py`), `YouTubeApiClient` over `httpx` with quota tracking and bounded retries (`backend/app/infrastructure/youtube_client.py`), `VideoRepository` (`backend/app/repositories/videos.py`), `DiscoveryService` (`backend/app/services/discovery.py`), and `/api/v1/videos` + `/api/v1/discovery` routes (`backend/app/api/videos.py`).
- Typed configuration settings (`youtube_api_key` masked in `repr`, `discovery_lookback_days`, `discovery_min_duration_seconds`, `discovery_max_results_per_channel`, `discovery_quota_limit`) and `httpx` + `isodate` backend dependencies.
- Frontend Videos page (`frontend/src/features/videos/videos-page.tsx`) and Zod-validated API client (`frontend/src/services/videos.ts`) with summary cards, IST date formatting, search/status/sort/pagination controls, and manual discovery trigger.

### Verification — Phase 3

- Backend: 108 tests pass (59 Phase 3 discovery/repository/client/API/security/quota tests with mocked YouTube responses + 49 Phase 1 & 2 tests); Ruff format/lint, strict mypy (32 files), and Alembic upgrade/check pass.
- Frontend: 26 tests pass across 4 Vitest files (10 Videos page tests including channel dropdown filter, individual channel discovery, and publication date filter + 16 existing tests); ESLint, Prettier, strict TypeScript, and Vite production build pass.
- Playwright: 9 E2E scenarios (`foundation.spec.ts`, `channels.spec.ts`, `videos.spec.ts`) pass against both local development servers and Docker Compose production hosting (`http://127.0.0.1:8080`).
- Docker: images rebuilt, containers healthy, `alembic check` clean, and SQLite video persistence verified across forced container recreation (`docker compose up --force-recreate --wait`).
- Live YouTube Data API v3 verification: passed against Docker Compose (`docker-compose.yml` updated to pass `YOUTUBE_API_KEY` and `DISCOVERY_*` env vars) with two active channels (`freeCodeCamp.org`, `CS50`), confirming canonical channel ID resolution, video metadata persistence, duplicate prevention on repeat runs, quota accounting (`api_requests_made=5` then `3`), UI rendering, and zero API key exposure in logs or responses.

### Documentation — Phase 3

- Updated `.env.example`, `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`, and created `docs/PHASE3_REPORT.md`.

### Added — Phase 4 (2026-11-27)

- Added `yt-dlp==2026.11.23` backend dependency and typed download configuration (`DOWNLOAD_MAX_RESOLUTION`, `DOWNLOAD_AUDIO_ENABLED`, `DOWNLOAD_CONCURRENT_LIMIT`, `DOWNLOAD_RETRY_ATTEMPTS`, `DOWNLOAD_TIMEOUT_SECONDS`, `DOWNLOAD_MIN_FREE_DISK_MB`, `DOWNLOAD_DIR`).
- Extended `VideoRecord` and `VideoEntity` with download lifecycle fields (`download_status`, `local_video_path`, `actual_resolution`, `file_size_bytes`, `video_codec`, `download_progress`, `download_started_at`, `download_completed_at`, `download_retry_count`, `download_error`) via Alembic revision `91dda657a047_add_video_download_columns.py`.
- Implemented `YtDlpVideoDownloader` (`backend/app/infrastructure/ytdlp_downloader.py`) using `yt_dlp.YoutubeDL` Python integration (<=720p video-only, no audio/subtitles/playlists/metadata, path-traversal-safe ID-based filenames, `.part` resume, cancellation, timeout) and `FFprobeValidator` (`backend/app/infrastructure/media_probe.py`).
- Implemented `VideoDownloadService` (`backend/app/services/downloader.py`) with non-blocking `ThreadPoolExecutor` execution, per-video concurrency lock, duplicate download prevention, disk space validation, bounded retries, startup stale-download reconciliation, and safe local file deletion.
- Added `/api/v1/videos/{id}/download`, `/api/v1/videos/downloads/bulk`, `/api/v1/videos/{id}/download/progress`, `/api/v1/videos/downloads/active`, `/api/v1/videos/{id}/download/cancel`, `/api/v1/videos/{id}/download/retry`, and `DELETE /api/v1/videos/{id}/download`.
- Extended frontend `VideosPage` (`frontend/src/features/videos/videos-page.tsx`) and `frontend/src/services/videos.ts` with row/bulk selection, download/cancel/retry/delete-with-confirmation actions, real-time progress/speed/ETA polling while active, resolution/file-size metadata, and error display.

### Verification — Phase 4

- Backend: 123 tests pass (15 new Phase 4 tests including synthetic FFmpeg/FFprobe fixtures + 108 Phase 1–3 regression tests); Ruff lint/format, strict mypy (38 files), and Alembic check pass.
- Frontend: 30 tests pass across 4 Vitest files; ESLint, Prettier, strict TypeScript, and Vite production build pass.
- Playwright: 9 E2E scenarios pass locally and 9 pass against Docker Compose.
- Live Docker verification: downloaded authorized sample `jNQXAC9IVRw` inside Docker (`320x240`, `av1`, `223779` bytes, no audio), verified file and DB persistence across `docker compose up --force-recreate --wait`, and verified safe deletion.

### Added — Phase 4 Stabilization (2026-11-27)

- Persisted `downloaded_bytes`, `total_bytes`, and `download_requested` on `VideoRecord` via Alembic revision `b0f3f4fb90a4_add_download_byte_tracking_and_recovery_.py`, with throttled SQLite progress updates (`>= 2s` or `>= 5%` delta) and `is_live` distinction for transient speed/ETA.
- Added graceful `SIGTERM`/shutdown handling (`DownloadInterruptedError`) that stops accepting new requests, preserves `.part` files and `download_requested=True` state, and automatically recovers interrupted/pending downloads on startup (`recover_interrupted_downloads()`) while respecting `DOWNLOAD_RETRY_ATTEMPTS` and never restarting explicitly cancelled downloads.
- Replaced the fixed 600s wall-clock cap with `DOWNLOAD_CONNECT_TIMEOUT_SECONDS` (30s), `DOWNLOAD_INACTIVITY_TIMEOUT_SECONDS` (120s), and optional `DOWNLOAD_MAX_TOTAL_TIMEOUT_SECONDS` (`None` by default), plus periodic mid-download disk-space checks.
- Verified with 125 backend tests, 30 frontend tests, 9 local + 9 Docker Playwright E2E tests, and a live 720p Docker recovery test (`aqz-KE-bpKQ`, `1280x720`, `av1`, `71283827` bytes, no audio) across `docker compose restart backend`.

### Documentation — Phase 4

- Updated `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`, `.env.example`, and created `docs/PHASE4_REPORT.md`.

### Known open items

- Validate authorized media acquisition and YouTube discovery with actual credentials/permissions.
- Benchmark smartboard processing, obstruction removal and deduplication with representative videos.
- Confirm 720p readability and practical throughput.

## Entry convention

For subsequent completed tasks, use Added, Changed, Fixed, Removed, Security, Documentation or Verification headings as relevant. Include the phase and actual outcome. Add a dated version section only for a real release; leave ongoing development under Unreleased. Keep detailed test evidence in the phase completion report.


### Added — Phase 5 Frame Extraction (2026-11-27)

- Independent FFmpeg interval and explicit-timestamp extraction with source PTS,
  original-resolution lossless PNGs, atomic manifests, integrity validation and cancellation.
- Independent persistent extraction states, conditional job claims, bounded workers,
  throttled progress, transient resource retries and restart reconciliation. Shared media
  locking prevents conflicting acquisition/deletion. Source videos remain intact.
- Extraction API and Videos page actions for individual/bulk requests, configurable
  intervals, counts/progress, cancel/retry, confirmed frame deletion and lazy paginated
  previews with original-resolution links.
- Benchmark-selected sparse seeking (configurable sequential alternative): the authorized
  5179-second 1280×720 AV1 lecture produced 87 frames in 35.15 seconds on the host;
  sequential sampling took 276.33 seconds. Docker recovery completed the same lecture
  and retained validated frames across recreation. See docs/PHASE5_REPORT.md.
- Updated configuration, architecture, roadmap, API documentation and verification report.
  No new dependencies; no Phase 6 algorithms, OCR, AI or PDF generation.

### Changed — Phase 5 stabilization (2026-11-27)

- Added a digest-pinned multi-architecture Deno runtime and matching locked yt-dlp EJS
  solver; explicitly configured runtime selection and disabled remote component downloads.
- Sanitized acquisition failures and upstream logging while retaining actionable dependency,
  permission and connectivity messages.
- Shared process-group termination between FFmpeg and cancellation-aware FFprobe, with
  distinct cancellation, shutdown and timeout handling and forced cleanup of children.
- Added conservative 48-hour extraction-intermediate retention with dry-run, counts/bytes,
  descriptor-based symlink protection and coordination through the existing owner lock.
- Protected active/recoverable jobs, successful generations, newest failed attempts and all
  source videos. Added disk checks during final PNG copying and actionable quota/space errors.
- Retained restart-based incomplete extraction recovery; documented checkpointing tradeoffs
  and added regression coverage for mismatched, corrupt and incomplete recovery candidates.
- Added non-root Docker runtime/EJS smoke checks to image construction and CI.
- Stabilization verification and measured results are recorded in `docs/PHASE5_REPORT.md`.


## Phase 6 — 2026-11-27

- Added local headless OpenCV/NumPy/scikit-image smartboard isolation, perspective correction,
  normalized/channel crops, conservative grouping/deduplication, foreground hypotheses,
  observed-pixel and temporal-median reconstruction, bounded five-second adaptive sampling
  and validated manifests with source references and per-primary retention decisions.
- Added independent durable slide jobs, atomic publication with previous-generation
  preservation, cancellation/recovery/resource retries, media-operation guards, safe deletion,
  paginated generation-qualified preview APIs, and Videos page processing/comparison/crop UI.
- Verified 241 backend tests (including opt-in authorized samples), 40 frontend tests,
  11 local and 11 Docker browser scenarios, lint/format/types/build/migrations, and 489 file
  hashes across Docker recreation. Authorized lecture: 87 inputs + 40 additional samples →
  86 candidates, one redundant outro excluded, one partial fusion, all candidates require
  manual review. No complete question coverage or verified reconstruction-accuracy claim.
- Updated configuration, architecture and operational documentation. See docs/PHASE6_REPORT.md
  for thresholds, resource/storage measurements, visual artifacts, failures and limitations.
  Phase 7 remains unstarted; no commit or push.


### Changed — Phase 6 Optimization & Stabilization (2026-11-27)

- Added persistent per-channel smartboard crop/perspective profiles (`channel_board_profiles` table, Alembic revision `c3d8e1f2a4b5`, `ChannelBoardProfileRepository`, and `GET/PUT/DELETE /api/v1/channels/{id}/board-profile`), automatic reuse for videos from the same channel, and aspect-ratio/edge-structure fallback validation.
- Separated chronological slide segmentation (`compare_visible` with mutually visible region SSIM, 4×4 grid cell change inspection, edge Jaccard, and new-annotation/highlight stroke detection) from duplicate representative selection; prevented uncontrolled transitive drift by checking both segment anchor and previous frame.
- Prioritized best-frame selection (`select_best_or_reconstruct` and `score_candidate`) using visible board coverage and visible-region sharpness/contrast before attempting observed-pixel fusion.
- Replaced chronological early-segment adaptive budget exhaustion with duration-scaled, whole-video priority-based sampling across 4 temporal quarters, stopping early once a clear observation is found.
- Added meaningful quality categories (`clear_original`, `improved_original`, `reconstructed`, `incomplete`, `uncertain`) and separate `crop_reliability`, `visible_coverage`, and `grouping_confidence` indicators; updated frontend Zod schemas and `SlidePreview`.
- Reduced intermediate output storage by referencing immutable Phase 5 frames for unmodified originals, avoiding duplicate crop/slide copies, and making diagnostic masks opt-in (`save_diagnostics=False` by default).
- Verified 245 backend tests (1 opt-in skipped), Ruff lint/format, strict mypy (56 source files), 40 frontend Vitest tests, ESLint/Prettier/`tsc -b`/Vite build, and 11 local Playwright E2E tests. Authorized 86-minute lecture benchmark (`vqYNwaqFPJM`): 87 inputs → 76 slides (11 duplicates excluded, 0 distinct questions lost), 65 distributed adaptive samples, 58 manual reviews (down from 86), 152.6 MB output (down from 351.8 MB, -56.6%). See `docs/PHASE6_REPORT.md`.

## 2026-11-29 — Phase 8.1A implementation prepared; live validation pending

- Added a separate regular-Chrome Manifest V3 extension with strict TypeScript/Vite, canvas/tabCapture/visible-tab strategies, paused seeks, full-frame geometry crop, one JPEG 85 encode, local IndexedDB pending uploads, minimal controls and explicit interruption recovery.
- Added default-disabled authenticated `/api/v1/capture-poc` endpoints, installation ownership, additive isolated SQLite tables, retry-safe bounded JPEG uploads, completeness/integrity checks, exact JPEG embedding through the existing PDF generator and measurement exports.
- Added POC Docker configuration and nginx upload handling, automated regression tests and a report with installation instructions, API/security details, limitations and pending real-world acceptance. Legacy processing and outputs are preserved; no replacement or future phase is accepted.

## 2026-11-29 — Chrome capture resolution support

- Allow decoded 360p and 480p playback alongside 720p at start/resume and after seeking. Preserve native screenshot dimensions without upscaling; retain JPEG quality 85.
- Centralize supported heights/output cap, add regression tests for accepted/rejected resolutions and native-size rendered captures, and update popup guidance and POC documentation. No new dependencies or backend contracts.

## 2026-11-29 — Chrome capture 409 recovery

- Diagnose rejected Start while an existing capture awaited user action with 66/81 screenshots saved after a stale-frame check.
- Show validated backend capture errors, recover unfinished job status/progress before creating a new job, preserve active tab/generation and screenshots, and guide explicit Resume/Cancel. Clear superseded new-job request metadata when resuming/recovering; retain the IndexedDB screenshot outbox.
- Add regression tests for actionable errors, safe fallback errors, recovery without automatic capture, running-job identity and completed/cancelled/failed jobs.

## Phase 9.4 — 2026-11-30

- Automatically process durable stream uploads with native FFprobe/full FFmpeg decoding, SHA-256
  validation, interval screenshots, exact JPEG quality 85 and the existing lossless PDF pipeline.
- Separate backend capacity; preserve frames on controls/restart; expose processing metrics and CLI
  status/regeneration. Publish stream PDFs through existing library/preview routes.
- Verify exact screenshot/PDF correspondence before durable completion and recoverable video cleanup;
  retain receipts, failed sources, historical screenshots and PDFs. Add synthetic native regressions.


## 2026-11-30 — Phase 9.5 manual-testing corrections

- Added transactionally persisted, paginated per-video stream execution history and Copy Logs.
- Scoped active errors and progress to the current execution stage.
- Added observed contextual worker controls and stopped-worker availability heartbeats.
- Derived dashboard waiting reasons from backend queue, retries and expiring availability.
- Added an additive migration with existing verified pre-migration backup protection.
- Investigated four-worker orchestration; live verification remains user-only. Acquisition, QUIC
  diagnostics, retry policy and 512 MiB memory limit are unchanged.
- See `docs/PHASE9_5_CORRECTIONS_REPORT.md` for actual checks and manual verification.

## Phase 9.9 — production deployment automation (2026-12-01)

- Merge manually accepted stream pipeline after passing latest PR CI; retain Canvas fallback.
- Add production-only reusable Quality gates, scanned AMD64 GHCR image pair and extension artifact.
- Add persistent maintenance gate, conservative drain, offline full backup and schema-aware rollback.
- Add dedicated runner installer/pre-job guard and deployment regression checks.
- Install persistent guarded runner and protect production branch/environment. Complete automated
  deployment and private-image update, including verified full backup and LAN/auth/database checks;
  see `docs/PHASE9_9_REPORT.md` for actual results and accepted risks.

- Address confirmed image findings with Debian Trixie/native-package updates, removal of build-only
  uv tools, supported Nginx and patched Alpine packages; retain non-root runtime.
- Add target-image synthetic native/PDF verification and full vulnerability report artifacts.
  User approved documented distribution-unfixed risks; fixable high/critical findings remain blocked.

- First protected production deployment passed all gates and LAN health checks.
- Replace unexpectedly public code-only image packages with requested new private names and enforce
  package visibility before issuing a deployable digest manifest. Original packages remain retained.

- Verify both replacement packages are private, deny anonymous pulls and complete all nine
  Production jobs at `1e4a8933c470b30ace640efc6306e954691a8609`; runner returns online/idle.
