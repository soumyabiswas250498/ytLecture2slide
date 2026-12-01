# Development plan — ytLecture2slide

## Production-only GitHub Actions — complete (2026-12-01)

Restrict automatic workflow runs to pushes to `production`. Quality remains reusable and is
called by Production before publication/deployment; standalone push and pull-request triggers
are removed. No application, dependency or deployment-job changes. No next-phase work authorized.
Removed conflicting pre-push required checks from production ruleset `28448931`; retained deletion
and force-push protection with no bypass actors. Quality gates publication/deployment after push.

## Discovery preferences and include keywords — 2026-12-01

Implement the requested title inclusion editor and persisted discovery lookback (1–30 days),
reusing exclusion matching and the existing settings store. Preserve existing records/artifacts,
apply exclusion precedence, and cover save/reload and both discovery routes with regression tests.
See [completion report](docs/DISCOVERY_SETTINGS_REPORT.md) for validation and deployment status.
Local Docker deployment completed on user request; port 8080 serves the new settings, readiness
and settings endpoints return HTTP 200, and all 138 library videos remain present.
No subsequent phase is authorized by this task.

## Release preparation — 2026-12-01

Phase 9.1–9.8 implementation is committed on `experiment/stream-download-capture`.
Current authorization permits release review, focused blocking fixes, commits, push and a PR
targeting `main`, superseding historical commit/push restrictions below. See
[verification and security findings](docs/RELEASE_PREPARATION_REPORT.md).
The approved experimental PR was merged after passing GitHub Actions and user acceptance.
Phase 9.9 deployment status and remaining work are recorded at the end of this plan.

## Stream upload HTTP 413 correction — 2026-12-01

Aligned the backend default with the existing 1 GiB extension budget. All 33 upload tests pass,
including allocation-free checks of the observed 615,212,053-byte size and admission boundaries;
Ruff lint/format and targeted mypy pass. Backend rebuilt/recreated locally; effective limit verified
as 1073741824 bytes, both containers healthy, proxied readiness HTTP 200. Actual lecture upload/PDF
acceptance requires retrying the affected job. Existing PyMuPDF/SWIG deprecation warnings remain.
No new development phase or dependencies.


## Phase 9.7 — legacy Canvas removal (2026-12-01)

Canvas execution removed; shared workers, pairing, protected historical artifacts and PDF
regeneration retained. Historical recapture now queues stream work. No dependencies or migrations.
Regression, build and deployment results: [Phase 9.7 report](docs/PHASE9_7_REPORT.md).
User-operated Chrome acceptance remains pending. Stop here; Phase 9.8 requires explicit approval.
Entries below record prior phases and their then-current scope.


## Temporary OPFS staging follow-up — 2026-12-01

Implemented session-scoped OPFS video staging, sequential bounded writes, direct File upload,
conservative async cleanup and explicit storage failures without RAM fallback. Approved budget
remains 1 GiB. See [implementation report](docs/OPFS_STAGING_REPORT.md) and
[manual memory acceptance](docs/OPFS_MEMORY_ACCEPTANCE.md). Automated checks/build pass; Chrome
RSS/throughput and slow-disk acceptance remain pending. No Phase 9.7 or Canvas removal.

## Phase 9.6 — recovery, stability and resource optimization

Implemented durable staged-upload recovery, expired-lease receipt reconciliation, full-decode
checkpoint reuse, per-attempt processing timeouts, Blob/listener release, weak checksum caching,
coalesced bounded diagnostics and Docker log rotation. Synthetic restart/stability/security checks
and deployment evidence are in [Phase 9.6 report](docs/PHASE9_6_REPORT.md). Manual Chrome acceptance
remains with the user. Phase 9.7 is unstarted; Canvas remains. Earlier entries below are historical.

## Thumbnail display correction — 2026-11-30

Allow the two HTTPS YouTube thumbnail hosts in the production image CSP. Verified 33 Videos
Vitest tests, one offline Playwright browser regression, ESLint, TypeScript, changed-test
Prettier and production build. Initial sandboxed Chromium launch was blocked by macOS;
the permitted rerun passed. Existing Zod annotation and bundle-size build warnings remain.
No dependencies, API or architecture changes; live visual acceptance remains with the user.
Frontend rebuilt and redeployed; Nginx syntax validation, HTTP 200 health response with the
updated CSP, and Docker healthy status passed.

## Phase 9.5A — authentication and access protection (2026-11-30)

Implemented dedicated login, durable administrator sessions, global frontend guard, deny-by-default
API authorization, worker-origin hardening and protected artifact delivery. See
[security report](docs/PHASE9_5A_SECURITY_REPORT.md) and
[route inventory](docs/ENDPOINT_AUTHORIZATION.md). Automated verification and deployment evidence
are recorded in the report. Manual browser/extension acceptance remains with the user.
Phase 9.6 is not started.

## Processing width follow-up — 2026-11-30

Use 336px Processing content width (360px including cell padding) and prevent transfer
metrics wrapping. Center Processing heading, status/logs and metrics.
All 57 relevant tests, lint, TypeScript and production build passed; frontend redeployed and
health returned `ok`. Existing build warnings remain. User visual acceptance pending.

## Videos table width follow-up — 2026-11-30

Narrow Video to 240px with single-line title ellipsis; expand Processing into remaining width
with a 288px minimum. All 33 Videos tests, lint, TypeScript and production build passed.
Frontend rebuilt/deployed; health endpoint returned `ok`. Existing build warnings remain.
Visual acceptance remains with the user.

## Videos table alignment follow-up — 2026-11-30

Center PDF content and normalize column spacing. Preserve horizontal overflow and compact rows.
33 Videos tests, lint, TypeScript and production build passed. Frontend rebuilt/deployed;
health endpoint returned `ok`. User visual verification remains pending.

## Videos table UI follow-up — 2026-11-30

Redistribute existing actions by column, keep compact icon rows and preserve lifecycle controls,
artifact access and confirmations. All 113 frontend tests, ESLint, TypeScript, changed-file
Prettier checks and production build passed. Frontend container rebuilt and deployed; health
endpoint returned `ok` and served asset hashes match the build. Non-blocking jsdom navigation,
Zod annotation and bundle-size warnings remain. User visual acceptance pending; no browser
automation used. Phase 9.6 remains unstarted.

## Browser media retention limit — 2026-11-30

Raised the default shared browser media budget to 1 GiB as requested. Active downloads and
retained videos continue to share the limit; runtime memory overhead is additional.
No storage architecture or concurrency changes are included in this follow-up.

## UI follow-up — header and footer organization (2026-11-30)

Implemented the requested three-column top row and moved worker counts/settings guidance into
the footer. All four worker cards remain visible without list scrolling in browser fixtures.
See [validation report](docs/POPUP_REDESIGN_REPORT.md). No subsequent phase work.

## UI follow-up — four workers without list scrolling (2026-11-30)

Implemented a 760px popup with two-by-two worker cards, compact header/footer and no worker
list height cap or scrolling. Browser verification covers four long lecture titles and mixed
states including an actionable error. Details: [popup report](docs/POPUP_REDESIGN_REPORT.md).
No processing changes or next-phase work.

## Worker status indicator — 2026-11-30

Added a green dot for running workers (active or idle), red for stopped, amber while
starting/stopping and gray for disconnected/stale status. Status text remains available.
No worker lifecycle changes or new dependencies.

## UI follow-up — minimal popup redesign (2026-11-30)

Implemented compact connection/setup panels, worker cards with grouped metrics, restrained
styling and collapsible diagnostics. Removed the popup About & notices section as requested. Dashboard remains the sole worker-count control.
Verification and manual limitations: [popup report](docs/POPUP_REDESIGN_REPORT.md).
No acquisition changes, deployment or next-phase development.

## UI follow-up — dashboard worker-count control (2026-11-30)

Remove popup worker selection and use dashboard download capacity directly, including for
installations with older saved counts. Keep popup Start/Stop and monitoring; simplify its
summary and explain where to change capacity. No next-phase work or deployment included.

## Approved follow-up — missing duration and recording readiness (2026-11-30)

Implement fresh duration fallback, explicit broadcast readiness detection, and persisted readiness
checks for up to 12 hours. Release waiting assignments without consuming download retries, preserve
pause/cancel controls and all media checks, and display actionable waiting/expiry status.
Deployment and verification against the two original YouTube recordings remain operator steps;
no live-video availability is inferred from automated fixtures. Stop after this follow-up.

## Approved follow-up — immediate requests and POC session/error alignment (2026-11-30)

Implemented immediate native fetch with asynchronous background tracking, latest valid session
capture until metadata is ready, and safe SABR names/codes in diagnostics and worker explanations.
Kept 480p/360p-only selection, strict integrity checks and existing backend control. Session
updates share resolver lifecycle serialization; cancellation/timeout cleans up pending metadata.
Current validation and remaining manual acceptance: [alignment report](docs/POC_ALIGNMENT_REPORT.md).
No deployment or new phase authorized.

## Historical follow-up — restore POC segment recovery (2026-11-30)

Implemented two bounded SDK segment retries and composed SDK/acquisition cancellation, retaining
backend whole-download control and all completeness checks. Clear stale current errors on
automatic retry. Real-SDK synthetic UMP coverage and all 265 extension tests pass, together with
lint, formatting, type checking and production build. Live ordinary-Chrome download/upload/PDF
acceptance remains user-operated.
See [implementation report](docs/POC_RECOVERY_REPORT.md). This supersedes earlier zero-SDK-retry
rules; no backend deployment, persistent browser changes or Phase 9.6 work.

## Historical follow-up — QUIC download diagnostics (2026-11-30)

Implemented per-attempt browser/media request correlation, bounded safe error diagnostics,
HTTP-200 body-read failure evidence, aggregate progress logging and clearer popup errors.
Existing backend retry policy, acquisition strategy, pairing and public APIs remain unchanged.
Rebuilt extension; actual verification and manual QUIC-disabled comparison are in
[the follow-up report](docs/QUIC_DOWNLOAD_REPORT.md). Live transport mitigation remains pending
user-operated Chrome testing. No backend deployment, permanent browser changes, Phase 9.6,
commit, push or merge.

## Current phase — 9.5 (2026-11-30)

Dashboard/extension stream integration is implemented: stream queue/controls and full lifecycle
metrics, separate acquisition/backend worker monitoring, persistent independent capacity settings,
popup worker preferences and start/drain-stop, native screenshot navigation, centred metadata,
HH:MM:SS utilities, unified artifact controls and preserved Canvas history.

Verification, deployment, preservation evidence and manual reload/testing instructions are recorded
in [Phase 9.5 report](docs/PHASE9_5_REPORT.md). Live Chrome acquisition reliability remains a separate
acceptance requirement. Stop for user review. Do not begin Phase 9.6 or remove Canvas (9.7).
No commit, push or merge is authorized.


## Historical phase — 9.3 (2026-11-30)

Complete-video transfer implemented: authenticated streaming upload, bounded storage, SHA-256,
atomic durable publication/receipts, four-worker support, upload metrics, original-Blob retention,
backend Pause/Resume/Cancel/Retry and response-loss/restart recovery. Jobs stop at `uploaded`.
Backend/proxy deployment preserves existing application data and pairing; extension built in
`extension/dist`. See [Phase 9.3 report](docs/PHASE9_3_REPORT.md) for actual verification and
manual steps. One user-operated live acquisition/upload now has matching backend SHA-256,
durable receipt, released slot and 0 B retained memory. Fixed stale popup footer/finished-stage
text; 214 extension tests pass. Broader live controls/recovery/concurrency acceptance is pending.
Stop at this phase. Phase 9.4 processing, full dashboard and Canvas removal await explicit approval.

Phase 9.2 acquisition history: [report](docs/PHASE9_2_REPORT.md). Its exact POC acquisition path
and bounded detailed tracing remain; previous descriptions saying upload is absent are historical.

Phase 9.1 is accepted. Its contracts remain documented in [Phase 9.1 report](docs/PHASE9_1_REPORT.md).

## Manual acceptance bug-fix checkpoint — 2026-11-30

Implemented in order 1/2/4/5/6/7 before native Issue 3 investigation. Automated checks pass;
see `docs/MANUAL_TESTING_BUGFIX_REPORT.md`. Paused decoded-frame recovery has live evidence,
but fresh background startup, non-normal-window grouping and missing ownership proof remain
unaccepted. Workers are stopped; no queued/active jobs; capacity remains one. All 95 original
media files are unchanged. Continue this assigned bug-fix scope only when requested; no next
phase is approved. Resolve retained-tab ownership through explicit review before restart.


## Historical phase — 8.2F (2026-11-30)

Coding, resource/security audit, discovery optimization, verified manual screenshot retention,
compact dashboard storage controls, automated fixtures/benchmarks and operations documentation
are implemented. Automatic deletion is disabled; no discovery scheduling is introduced.
See [the completion report](docs/PHASE8_2F_REPORT.md) for actual checks, deployment and limitations.

The user explicitly waived the earlier live Phase 8.2D prerequisite for this coding phase.
Native Chrome control, live YouTube capture, authentication, restart/failure experiments,
1/2/4-worker capture benchmarking and live bandwidth/resource measurements remain deferred.
Production capacity remains 1. Phase 8.2D is not fully accepted and production readiness is
not established. Complete [user-assisted manual acceptance](docs/MANUAL_ACCEPTANCE_CHECKLIST.md)
and obtain user review before any later phase or concurrency increase. No commit/push/merge.

## Previous phase — 8.2D stabilization (2026-11-29)

Status: **Checkpointed and stopped at the user's request; final live acceptance incomplete**.
Grouping/ownership, decoded initialization, completion-driven closure and safe recovery are
implemented; final extension checks pass (81 tests, lint, types, format and build).
Separate jjs recapture/reference PDFs each have 45 pages; all 19 suspect positions match exactly.
All 255 original JPEG/PDF hashes remain unchanged.

Background rendering/startup failures remain. Bounded 1/2/4 observations produced 17/15/7 of
251 frames with no completed lectures/PDFs; full speedup/resource comparisons are pending.
Backend restart/recreation preserved 204 frames; Chrome restart preserved 196 but exposed lost
ownership proof and duplicate grouping. The later fail-safe guard needs controlled live restart
acceptance. Collapse/cancellation/tab-close recovery have bounded evidence; minimized/MV3,
network/upload/PDF interruption and final-build full recapture remain open.

Workers are stopped, no jobs queued/active, and concurrency is restored to 1. Originals,
partial captures, PDFs, pairing and volumes remain intact. Retained test tabs/groups need review;
synced-group deletion was previously rejected by automatic approval review and was not bypassed.
On explicit resume, investigate background rendering before repeating complete live workloads.
See [checkpoint report](docs/PHASE8_2D_STABILIZATION_REPORT.md). No Phase 8.2F or commit/push/merge.

## Previous phase — 8.2E (2026-11-29)

Deployment consolidated onto original port 8080; temporary verification stacks stopped,
all volumes retained. Existing extension remains paired to 8080.

Dashboard capture integration implemented: backend statistics, selected/filtered queueing,
job controls, independent worker monitoring, paginated native screenshot viewer, unified
historical/capture PDF Library, protected previews/downloads/ZIPs and persistent GUI settings.
Preserved existing pairing work and historical data. Automated and Docker evidence, screenshots,
limitations and exact acceptance status: [Phase 8.2E report](docs/PHASE8_2E_REPORT.md).

Live authorized YouTube discovery → four regular Chrome workers → quality/mute verification
remains pending. HTTP-worker fixtures do not certify browser playback. Stop for user acceptance;
Phase 8.2F discovery optimization/storage cleanup is not started.

## Previous phase — 8.2C & 8.2D (2026-11-29)

Phase 8.2C (IndexedDB removal, extension simplification, legacy `/api/v1/capture-poc/*`
removal, management endpoint security, and non-blocking PDF generation) and Phase 8.2D
(4-worker Chrome extension pool, Docker restart/recreation recovery, and 1/2/4-worker
benchmarks) are implemented and verified within documented limits on
`feature/chrome-extension-capture`. See [the Phase 8.2C report](docs/PHASE8_2C_REPORT.md) and
[the Phase 8.2D report](docs/PHASE8_2D_REPORT.md) for actual checks, benchmarks, and remaining
live-YouTube verification items. Stop here for user acceptance.

Next phase requires explicit approval: Phase 8.2E dashboard redesign and PDF Library
integration.

## Previous phase — 8.2B (2026-11-29)

Backend-controlled capture job orchestration implemented and verified on
`feature/chrome-extension-capture`: persistent SQLite queue (`capture_jobs`), deterministic
timestamp schedules, worker registration and renewable leases (`capture_workers`),
backend-controlled missing-frame detection and bounded instruction batches, centralized
per-timestamp retries (`capture_frame_retries`), automatic lossless PyMuPDF generation on
completion, startup recovery, and temporary `/api/v1/capture-poc/*` compatibility for the
Phase 8.1A extension. See [the Phase 8.2B report](docs/PHASE8_2B_REPORT.md) for actual checks
and acceptance status. Stop here for user acceptance.

Next phases require explicit approval: Phase 8.2C extension simplification, Phase 8.2D parallel
browser worker validation, and Phase 8.2E PDF Library integration and dashboard/cleanup.

## Previous phase — 8.2A (2026-11-29)

The user accepted the Chrome Canvas POC and authorized legacy cleanup. Download, FFmpeg,
OpenCV smartboard processing and scheduling phases below are historical and retired.
Phase 8.2A removes their executable code/configuration/UI/dependencies while preserving
capture, channels, discovery, metadata, exclusions, historical PDFs/history and all user media.
Database structures remain for integrity; no destructive migration is justified. SQLite backups
precede pending migrations. See [the completion report](docs/PHASE8_2A_REPORT.md) for actual
checks, deferred cleanup and acceptance status. Stop here for user acceptance.

Next phases require explicit approval: backend capture assignment/recovery, then any parallel
worker leases/capture, discovery optimization and final dashboard redesign. IndexedDB and
extension orchestration remain until pending screenshots can be recovered by the backend.

The roadmap below records earlier scopes and evidence; it does not re-enable retired features.


Status: Phase 1, Phase 2, Phase 3, and Phase 4 verified; final verification recorded in docs/PHASE1_REPORT.md, docs/PHASE2_REPORT.md, docs/PHASE3_REPORT.md, and docs/PHASE4_REPORT.md. Phase 5 is implemented and verified; Phase 6 implementation and verification are recorded below; Phases 7–10 are not started. Execute one phase at a time through Codex. Read AGENTS.md, REQUIREMENTS.md and ARCHITECTURE.md before changes. Do not start the next phase without approval. Update this plan and CHANGELOG.md with actual outcomes, not anticipated results.

## Phase 1 — Foundation

- Status: **Verified (2026-11-26)**. Backend 20 tests, frontend 11 tests, local and Docker browser suites 2 tests each, quality/build/migration checks and Docker persistence passed. See docs/PHASE1_REPORT.md for evidence. Phase 2 remains not started.

- Scope: initialize repository, Python/FastAPI and React/TypeScript/Vite foundations, typed configuration, basic health endpoint, Docker Compose development setup, quality tooling, test harnesses and CI. Establish SQLite migration approach and documentation. Install only dependencies necessary for this phase.
- Acceptance: backend and frontend start; health endpoint works; sample tests, linting and type checks pass; Docker configuration is validated and smoke-tested where available; actual setup commands are documented. No channel CRUD, video acquisition or processing implementation.

## Phase 2 — Channel management

- Status: **Verified (2026-11-27)**. Backend 49 tests (29 new channel tests + 20 Phase 1 tests), frontend 16 tests (5 new channel UI tests + 11 existing tests), local and Docker Playwright suites (3 tests each), linting, type checking, build, Alembic migration checks and Docker container recreation persistence passed. See docs/PHASE2_REPORT.md for evidence. Phase 3 remains not started.

- Scope: SQLite persistence, migrations, channel CRUD, enable/disable, CSV import and validation; channel identity fields and duplicate handling. Reusable frontend channel management UI.
- Acceptance: data survives restart; repeated CSV import is safe; invalid and unresolved rows are reported; CRUD and UI states tested. External canonical identity verification can be completed in Phase 3; never mark guessed IDs verified.

## Phase 3 — Video discovery

- Status: **Verified (2026-11-27)**. Backend 102 tests (53 new discovery/repository/client tests + 49 Phase 1 & 2 tests), frontend 26 tests (10 new Videos page tests + 16 existing tests), local Playwright E2E suite (9 tests), Ruff lint/format, strict mypy (32 files), ESLint, Prettier, strict TypeScript, Vite production build, and Alembic migration checks passed (all YouTube API calls mocked in automated tests; live API verification not executed without live `YOUTUBE_API_KEY`). See docs/PHASE3_REPORT.md for evidence. Phase 4 remains not started.

- Scope: official YouTube Data API adapter, search by channel and configurable keyword, canonical channel checks, seven-day publication window, duration and completed-stream filtering, video history and candidate deduplication. Manual discovery for testing, not continuous monitoring.
- Acceptance: fixtures cover irrelevant, short, wrong-channel, live, completed and duplicate videos; pagination and quota/error handling tested; credentials never exposed. Report actual live-service verification separately if authorized credentials are available.

## Phase 4 — Video acquisition

- Status: **Verified (2026-11-27)**. Backend 123 tests (15 new downloader/FFprobe/API tests + 108 Phase 1–3 tests), frontend 30 tests (4 new download UI tests + 26 existing tests), local and Docker Playwright E2E suites (9 tests each), Ruff lint/format, strict mypy (38 files), ESLint, Prettier, strict TypeScript, Vite production build, Alembic migration checks, live sample video acquisition in Docker (`jNQXAC9IVRw`, `320x240`, `av1`, `223779` bytes, no audio), and container recreation persistence passed. See docs/PHASE4_REPORT.md for evidence. Phase 5 results are recorded below.

- Scope: replaceable yt-dlp acquisition adapter for authorized video, local-video input, up to 720p video-only, temporary storage, progress, timeouts and safe cancellation/error handling.
- Acceptance: authorized fixture/local media works; resolution and audio policy verified; failure does not remove user originals; mocked adapter tests cover network and permission errors. No access-control bypass.

## Phase 5 — Frame extraction

- Status: **Verified (2026-11-27)**. Independent interval/timestamp extraction, original-resolution PNGs, source PTS manifests, persistent jobs, recovery/cancellation/retries, API and paginated UI are implemented. An authorized 5179-second 720p AV1 lecture produced 87 frames. Backend, frontend, local/Docker browser and container persistence evidence is recorded in docs/PHASE5_REPORT.md. Phase 5 stabilization adds Docker-contained JavaScript/EJS support, cancellation-aware FFprobe and conservative intermediate retention; evidence is in the stabilization addendum of the same report. Phase 6 was explicitly authorized and is recorded below.

- Scope: independent FFmpeg module, configurable primary sampling and arbitrary additional timestamps, PNG output and frame metadata.
- Acceptance: short synthetic videos prove interval, ordering and timestamp correctness; no unwanted downscaling; resource/error tests cover missing/corrupt inputs. Document start/end sampling policy.

## Phase 6 — Smartboard processing

- Status: **Stabilized and verified within documented limits (2026-11-27)**. Backend 248 tests (248 passed with `PHASE6_REAL_DATA`, 0 skipped), frontend 40 tests, Docker Playwright 11 tests, lint/types/build/migrations, Docker restart recovery & container recreation persistence, and 3-channel evaluation (`BSSEI Competitive vqYNwaqFPJM`, `TWS Academy 3jqcXCkRUDI`, `VSCE Academy 3S2vx41zkgY`) passed with 0 distinct question states lost. See docs/PHASE6_REPORT.md. No Phase 7 work is authorized.

- Scope: crop and perspective correction, same-slide grouping, teacher obstruction reduction through temporal/masked fusion, adaptive five-second sampling, conservative duplicate detection, quality flags and fallback.
- Acceptance: synthetic fixtures and representative authorized lectures demonstrate behavior; distinct questions and meaningful annotations are retained; uncertain reconstruction falls back to originals; report measured outcomes, failure examples and thresholds. Do not claim permanently hidden text is recovered. User visual review of real examples is required before approval to advance to Phase 7.

## Phase 7 — PDF generation and library

- Status: **Verified (2026-11-27)**. Backend 259 tests passed (1 opt-in real-data skipped), Ruff lint/format, strict mypy (77 files), Alembic `e5f6a7b8c9d0` upgrade/check, frontend 55 Vitest tests (11 files), ESLint/Prettier/`tsc -b`/Vite build, 14 local and 14 Docker Playwright E2E tests, real-world PDF generation (`vqYNwaqFPJM`, 77 pages, 92,008,735 bytes, lossless 1280×720), exclusion enforcement (`PbdheRRcLLg`, 409), individual/ZIP downloads, and Docker container recreation persistence passed. See docs/PHASE7_REPORT.md. Phase 8 remains not started.

- Scope: reusable image-to-PDF module with source timestamps, one retained image per page, lossless encoding, integrity checks and atomic publication; PDF library preview, filters and individual/bulk ZIP downloads.
- Acceptance: verify page count, image fidelity, chronology, safe paths, valid ZIP contents and failure behavior. Never delete temporary source files before validated output; preserve user-owned local originals.

## Phase 8 — Pipeline, queue and scheduler

- Status: **Verified (2026-11-27)**. Backend 272 tests passed (0 skipped), Ruff lint/format, strict mypy (87 files), Alembic `b2c3d4e5f6a7` upgrade/check, frontend 61 Vitest tests (13 files), ESLint/Prettier/`tsc -b`/Vite build, 15 local and 15 Docker Playwright E2E tests, Docker real-world pipeline execution + cleanup (1,404 intermediate files / ~2.87 GiB reclaimed), temporary scheduled trigger verification + 03:00 IST restore, and container recreation persistence passed. See docs/PHASE8_REPORT.md. Phase 9 remains not started.

- Scope: integrate completed modules; durable run/job state, one worker by default, daily 03:00 Asia/Kolkata schedule, manual run, bounded retries, safe cleanup and interrupted-job recovery. No continuous discovery.
- Acceptance: full local fixture-to-PDF integration; duplicate and overlapping runs prevented; restart and publication-crash recovery tested; schedule/timezone tested; successful job-owned files cleaned only after verified publication.

## Phase 9 — Dashboard and settings

- Scope: dashboard, counts, live stage/progress via polling, logs, job history, settings validation, Run Now and retry controls. Consolidate existing phase-specific UI.
- Acceptance: all relevant settings persist; status and counts reflect actual backend state; failed/skipped reasons displayed; responsive/accessibility checks; no fabricated percentages.

## Phase 10 — Validation and deployment

- Scope: end-to-end test suite, authorized sample batch, benchmark CPU/memory/disk/time, tune conservative thresholds, Docker homelab deployment instructions, backup/restore and operational troubleshooting.
- Acceptance: relevant tests, lint and types pass; production deployment smoke-tested in an available environment or explicitly reported unverified; operational limits documented; user accepts output quality. No throughput promises before measurement.

## Completion protocol for every phase

1. Inspect repository and confirm phase scope against requirements.
2. Implement only the assigned phase; reuse existing code and preserve unrelated changes.
3. Run relevant tests, linters, type checks and available smoke tests.
4. Update changed docs, roadmap status and changelog with factual results.
5. Report implemented files, decisions, dependencies, actual check results, acceptance criteria, known issues and pending work. Stop for approval.

Phase statuses: Not started / In progress / Blocked / Implemented (verification pending) / Verified. Do not mark Verified without evidence. User approval to advance is separate from test status.

## Phase 8.1A — Chrome extension capture proof of concept

- Branch: `feature/chrome-extension-capture`, baseline `8eef01c` (existing downloader implementation preserved).
- Implemented for validation: standalone MV3/strict TypeScript/Vite extension; three capture strategies; paused seeking at 60-second intervals; geometry crop; JPEG 85; IndexedDB retry outbox; authenticated isolated backend jobs/uploads/status/PDF/metrics; minimal controls and explicit intervention recovery.
- Automated checks and exact results: [Chrome extension POC report](docs/CHROME_EXTENSION_POC_REPORT.md).
- Status: **Live acceptance pending**. Authorized lectures: `KJ0OdCpIcZ4`, `Y0WVP4xzAR0`, `jjsNByVZHlo`. Installation in regular Chrome, authenticated playback, progressive real runs, benchmarks and three full lecture/PDF/recovery results remain unverified.
- Next gate: explicit local extension installation confirmation, then live tests and user acceptance. Do not remove existing implementations or proceed beyond this POC.

- Phase 8.1A resolution follow-up (2026-11-29): accept 360p/480p/720p with shared start/resume/seek validation and no upscaling. Lower-resolution live tests remain pending; previous 720p evidence is unchanged.

- Phase 8.1A conflict fix: preserve unfinished job state on Start, require explicit Resume/Cancel, and surface validated backend conflict details. Interrupted 66/81-frame live job remains recoverable; full acceptance is still pending.

## Phase 9.4 — Backend video processing

Implemented native validation/extraction, independent backend capacity, resumable frame storage,
verified PDF/library publication, persisted progress and recoverable source cleanup. Automated and
Docker verification are recorded in `docs/PHASE9_4_REPORT.md`. User-assisted authorized-video testing
remains manual. Stop at Phase 9.4; subsequent work requires explicit approval.


## Phase 9.5 corrections — review gate

Corrections implemented: active-error scoping, durable per-video lifecycle history, stage metrics,
observed Start/Stop worker controls, and backend-derived waiting reasons with expiring availability.
Four-worker source/test investigation found capacity one in the deployment; no acquisition or memory
change made. Pending user extension reload and manual acceptance, including the four-download test
in `docs/PHASE9_5_CORRECTIONS_REPORT.md`. Do not begin Phase 9.6 without explicit approval.

## Phase 9.8 — final verification and homelab preparation

Current authorized scope supersedes earlier phase gates. Production is AMD64 only.
Audit/regression, read-only ShellHub inspection, pull-only GHCR Compose, LAN restrictions and
verified offline backup/isolated restore are prepared; see [actual status](docs/PHASE9_8_REPORT.md).
Release candidate: v0.1.0, subject to documented blockers and manual acceptance.
At Phase 9.8 completion, Phase 9.9 remained unimplemented and required separate approval.
That approval and subsequent deployment are recorded below; the Phase 9.8 report is historical.

## Phase 9.9 — production automation (complete, 2026-12-01)

- [x] Verify approved experimental PR CI, merge into main, retain Canvas fallback.
- [x] Create feature/homelab-cicd; implement production-only workflow and maintenance/deployment safety.
- [x] Verify CI/CD PR checks and merge into main.
- [x] Install and verify dedicated trusted runner; protect production branch/environment.
- [x] Publish scanned AMD64 digest pair and production extension; complete first deployment.
- [x] Complete requested private-image replacement and verified backed-up update.
- [x] Verify actual update backup, rollback regression/isolated restore, LAN/auth/media health, and final report.

Production `1e4a8933c470b30ace640efc6306e954691a8609` is healthy at
http://192.168.0.100:8080. Both replacement images are private; all Production jobs passed.
See [Phase 9.9 report](docs/PHASE9_9_REPORT.md) for digests, evidence and accepted limitations.
No later phase started.
