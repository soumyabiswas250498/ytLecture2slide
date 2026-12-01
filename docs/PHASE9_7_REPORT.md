# Phase 9.7 — Legacy Canvas removal and project cleanup

Date: 2026-12-01. Implementation, offline regression, builds and deployment delivered.
User-operated Chrome acceptance remains pending. No Phase 9.8 work, Chrome/browser automation,
live YouTube requests, commits, pushes or merges were performed.

## Implementation and architectural decisions

- Kept the modular monolith, approved stack and existing stream acquisition strategy:
  download → OPFS staging → complete-file upload → native FFmpeg extraction → verified PDF.
  Production `extension/src/stream/` and `stream-background.ts` are unchanged. Shared OPFS budget
  remains **1 GiB**; no browser RAM or throughput improvement is claimed.
- Removed Canvas seek/playback/decoded-frame acquisition, screenshot transfer, worker tabs/groups,
  content script build, Canvas orchestration, request contracts and backend acquisition services.
- Retained shared installation pairing/authentication, worker registration/idle heartbeat, stream
  leases/generations/ownership, Start/Stop/preferences, progress, diagnostics and QUIC behavior.
- Historical screenshot/PDF functions remain under existing paths. New Canvas insertion through
  `CaptureTransaction.save` is rejected; existing rows still support artifact regeneration and
  cancellation. Startup does not requeue orphaned/expired Canvas acquisition. Recorded unfinished
  states remain historical. Cancel an unfinished historical job before queueing its replacement.
- Historical recapture queues a separate stream job with the original timestamps, including jobs
  without a discovered video row. Original identifiers, files and artifact links remain untouched.
  Legacy pause/resume/frame-retry controls are removed; compact tables and artifact viewers remain.
- Removed only confirmed redundancies. Shared JPEG integrity caching, storage/archive recovery,
  PDF cancellation/publication, retry backoff and worker infrastructure remain. No schema or
  migration changes. Standalone `stream-download-poc/` and Canvas fallback branch are preserved.

## Removed inventory

Retired APIs (prefix `/api/v1/capture`):

| Method | Removed path |
| --- | --- |
| POST | `/jobs` |
| POST | `/jobs/{job_id}/pause` |
| POST | `/jobs/{job_id}/resume` |
| POST | `/jobs/{job_id}/retry-frames` |
| POST | `/workers/{worker_id}/claim` |
| GET | `/workers/{worker_id}/jobs/{job_id}/instructions` |
| PUT | `/workers/{worker_id}/jobs/{job_id}/screenshots` |
| POST | `/workers/{worker_id}/jobs/{job_id}/failures` |
| POST | `/workers/{worker_id}/jobs/{job_id}/complete` |

Removed all five obsolete installation authorization exceptions. Unknown/retired paths remain
administrator-protected by default: no credentials → 401, installation → 403, administrator →
404/405. **77** registered method/path contracts remain, **71** protected. See
[endpoint authorization inventory](ENDPOINT_AUTHORIZATION.md).

Removed permissions: **`scripting`, `tabs`, `tabGroups`** (8 → 5 required permissions).
Pairing still uses `chrome.tabs.create` to open its approval page, which does not require `tabs`
permission. Retained `storage`, `offscreen`, `webRequest`, `declarativeNetRequest`, `alarms`;
all host/optional-host grants, framing rule and `mute-iframe.js` remain for working acquisition.

Removed configuration: `CAPTURE_MAX_UPLOAD_BYTES`, `CAPTURE_TIMESTAMP_TOLERANCE_SECONDS`,
`CAPTURE_INSTRUCTION_BATCH_SIZE`. Kept `CAPTURE_MAX_PIXELS` for native JPEG validation, shared
worker/retry limits and historical PDF/storage settings. Removed unused legacy API clients,
geometry/pool/snapshot contracts, capacity helper and resolution validator.

Dependencies added: **none**. Dependencies removed: **none**; remaining declared packages support
current functionality or development checks. Lockfiles and production dependency versions unchanged.

Removed files:

- `extension/src/capture.test.ts`
- `extension/src/capture.ts`
- `extension/src/chat.test.ts`
- `extension/src/chat.ts`
- `extension/src/content.ts`
- `extension/src/decoded-frame.test.ts`
- `extension/src/decoded-frame.ts`
- `extension/src/geometry.test.ts`
- `extension/src/geometry.ts`
- `extension/src/resolution.test.ts`
- `extension/src/resolution.ts`
- `extension/src/worker-lifecycle.test.ts`
- `extension/src/worker-tabs.test.ts`
- `extension/src/worker-tabs.ts`
- `extension/src/worker.test.ts`
- `extension/src/worker.ts`
- `extension/vite.content.config.ts`

## Intentionally retained compatibility

- `domain/capture.py`: historical status/strategy/frame/retry payloads, schedules, shared settings,
  worker/pairing contracts and failure classification. Canvas/tab/visible enum values decode old
  data; they no longer select an acquisition mechanism.
- `infrastructure/capture_models.py` and all Alembic history: existing tables, columns, discriminator
  defaults, primary/foreign keys and frame/retry mappings remain unchanged.
- `repositories/capture.py`, `capture_dashboard.py`: historical reads, existing-row updates,
  worker/installation transactions and persisted retry metadata. New stream rows use `save_stream`.
- `services/capture.py`, `capture_recovery.py`, `capture_storage.py`: historical frame inspection,
  archived screenshot extraction, lossless PDF regeneration, safe publication/cancellation,
  protected paths and verified retention. Shared retry backoff remains required by `StreamService`.
- PDF/video repositories and artifact routes: unified legacy/Canvas/stream library, previews,
  downloads and ZIP mappings. Historical pipeline run endpoints remain read-only.
- Frontend capture schemas, history/progress, screenshot viewer, PDF actions and session hooks:
  still needed for history, shared workers/settings, stream artifacts and administrator access.
- Legacy acquisition-only tests were retired with the implementation. Shared security, pairing,
  PDF concurrency/restart/cancellation, archive recovery and preservation tests were retained and
  adapted to seed historical data directly. End-to-end history coverage now uses an isolated seeded
  artifact, without reintroducing retired APIs; browser execution is deferred as requested.

## Before/after source and dependency statistics

Counts use physical lines and files with `.py`, `.ts`, `.tsx`, `.css` suffixes in each listed tree;
include tests under that tree, exclude build output, dependencies, migrations and documentation.
Baseline was recorded before editing this clean working tree; no source performance claim implied.

| Scope | Before files / lines | After files / lines | Line reduction |
| --- | ---: | ---: | ---: |
| `backend/app` | 67 / 12,438 | 67 / 11,467 | 971 |
| `backend/tests` | 23 / 7,782 | 25 / 6,785 | 997 |
| `extension/src` | 74 / 13,224 | 58 / 9,822 | 3,402 |
| `frontend/src` | 78 / 10,799 | 79 / 10,781 | 18 |

The three application source trees (including colocated extension/frontend tests) shrink by **4,391 lines**;
test-only backend files are counted separately above. The removed content build config is outside
these tree counts. Backend dependencies remain **11 production / 4 development**; extension
**2 / 10**; frontend **11 / 21**. Production Docker contexts still contain only backend/frontend;
the reference POC is not copied into either image.

## Automated tests and actual results

| Check | Result |
| --- | --- |
| Full backend Pytest | **319 passed**, 5 SWIG deprecation warnings; 86.64 s |
| Final historical storage/retirement checks after preserving JPEG cache | **27 passed**; 6.40 s |
| Extension Vitest | **280 passed / 24 files**; 1.58 s |
| Frontend Vitest | **126 passed / 19 files**; 4.70 s |
| Backend Ruff lint / format | Pass; 116 files formatted |
| Backend strict mypy | Pass; 113 source files |
| Extension/frontend ESLint / Prettier | Pass |
| Extension/frontend TypeScript / production builds | Pass |
| Manifest / stale Canvas asset checks | Pass: no `content.js`, no removed permissions |
| Compose validation / both Docker image builds | Pass |
| Deployed services / Nginx syntax | Both healthy; syntax passes |
| Deployed unauthenticated protected API checks | **71/71 return 401** through proxy |
| Deployed authenticated channels/videos/library/history/stream reads | Pass |
| Retired Canvas routes with administrator | 404/405 |
| Deployed pre-existing PDFs / screenshot bytes | **5 PDFs + 1 screenshot** match stored hashes |
| Git whitespace check | Pass |

Isolated synthetic tests cover complete stream receipt/upload/native extraction/PDF/cleanup,
four-worker assignment and isolation, OPFS startup/writes/deletion/shared budget, upload/download
retry and interruption recovery, duplicate exclusion, historical Canvas preview/archive recovery/
regeneration, durable sessions, CSRF, installation revocation, ownership/generation and limits.
New retirement checks verify route removal/auth policy, absence of execution methods, rejection of
new Canvas insertion and unchanged historical active records at startup. Historical recapture
client tests verify the stream endpoint, saved schedule and honest skipped-job errors.

Routine non-blocking warnings remain: PyMuPDF/SWIG deprecations, Zod bundler annotations,
frontend bundle size and jsdom unsupported navigation in the existing download test.
No Playwright/Chrome/live YouTube tests ran. The adapted browser scenario is not claimed as passed.

## Deployment and preservation

Verified immediate pre-deployment SQLite backup:
`/data/database/backups/app.9ac8ede7b8174619ad42ae06f95accf1.db`.

Integrity was `ok` before/after. Deployed rebuilt images using `docker compose up -d --wait`
on the existing `ytlecture2slide_application-data` volume and private environment. No data reset,
new migration, credential rotation, pairing reset or volume removal. Backend and frontend are
healthy at `http://127.0.0.1:8080`; readiness, login/CSP and authenticated local HTTP reads pass.

All **293 original media files** (**288 JPEGs + 5 PDFs**) retain identical SHA-256 hashes;
zero media additions/removals. All **19 table counts** match. Normalized table digests match;
all rows were separately compared against the verified backup. Differences are limited to
`capture_workers.last_heartbeat_at`/`updated_at`, `capture_installations.last_seen_at`, and
`stream_availability.heartbeat_at`, through normal extension liveness updates. Worker identities,
assignments, generations, statuses and errors match; every other data value is identical.

Preserved counts: **28 jobs** (5 completed, 22 cancelled, 1 failed), **288 frame rows**, 26 videos,
3 channels, 4 workers, 1 installation, 1 administrator session, 2 settings rows and 278 execution
events. Live pre-existing PDF verification covers the deployed artifacts; Canvas compatibility is
also explicitly covered by seeded offline tests and does not depend on production data composition.

Preservation manifests (media hashes and table counts/digests) are retained outside Git alongside
backups, mode 0600:

- `/data/database/backups/phase9_7-20261201-before.json`
- `/data/database/backups/phase9_7-20261201-after.json`

Raw manifests exclude some liveness timestamps but retain worker `updated_at`; its digest difference
is expected. The final exact backup-to-live comparison excludes only the liveness columns listed
above and confirms all other values are identical.

Canvas fallback branch remains `feature/chrome-extension-capture` at
`9f9240aa90620d595234421ffb0bacfbd85be1e1`. No branch checkout/reset or Git write was performed.

## Files created and modified

Created:

- `backend/tests/historical_capture.py`
- `backend/tests/test_canvas_retirement.py`
- `docs/PHASE9_7_REPORT.md`
- `frontend/src/services/stream.test.ts`

Modified:

- `.env.example`
- `ARCHITECTURE.md`
- `CHANGELOG.md`
- `PLANS.md`
- `README.md`
- `REQUIREMENTS.md`
- `backend/app/api/capture.py`
- `backend/app/api/capture_dashboard.py`
- `backend/app/core/access.py`
- `backend/app/core/config.py`
- `backend/app/domain/capture.py`
- `backend/app/infrastructure/capture_images.py`
- `backend/app/repositories/capture.py`
- `backend/app/services/capture.py`
- `backend/app/services/capture_recovery.py`
- `backend/scripts/seed_dashboard_verification.py`
- `backend/tests/test_capture.py`
- `backend/tests/test_capture_dashboard.py`
- `backend/tests/test_capture_orchestration.py`
- `backend/tests/test_capture_security_and_pdf.py`
- `backend/tests/test_capture_storage.py`
- `backend/tests/test_cleanup.py`
- `backend/tests/test_stream_orchestration.py`
- `docker-compose.yml`
- `docs/ENDPOINT_AUTHORIZATION.md`
- `docs/OPERATIONS.md`
- `extension/package.json`
- `extension/src/api.ts`
- `extension/src/connection.test.ts`
- `extension/src/connection.ts`
- `extension/src/contracts.ts`
- `extension/vite.config.ts`
- `frontend/e2e/capture-dashboard.spec.ts`
- `frontend/src/features/capture/capture-controls.tsx`
- `frontend/src/features/jobs/processing-jobs-page.test.tsx`
- `frontend/src/services/capture.ts`
- `frontend/src/services/stream.ts`

Deleted files are listed above. Ignored extension/frontend distribution output was rebuilt;
no generated builds, backup/database files, private credentials or media are added to Git.

## Acceptance status and manual instructions

| Requirement | Status |
| --- | --- |
| Remove Canvas execution and unnecessary extension permissions | Complete |
| Preserve stream acquisition, OPFS, network behavior, worker controls | Code preserved; offline tests pass |
| Preserve security and historical data/artifact compatibility | Automated checks and preservation verification pass |
| Full applicable offline regression, lint, types and production packaging | Pass |
| Verified backup, healthy deployment, fallback branch retained | Complete |
| Updated architecture/requirements/operations/inventories/report | Complete |
| Chrome/manual acceptance and live OPFS RSS/throughput | Pending user |

1. Reload the existing unpacked **extension/dist** entry without clearing pairing or preferences.
   Review permission changes; confirm connection, worker selection and Start/Stop still work.
2. Sign in; open old jobs, screenshots and PDF Library entries. Preview/download an existing PDF,
   regenerate from historical screenshots, and verify logout protects APIs/media.
3. With one worker, queue a short authorized lecture and verify download → upload → validation →
   extraction → PDF, stage-specific progress, execution logs and verified source cleanup.
4. Confirm there are no acquisition worker tabs/groups. Existing hidden iframe/offscreen and
   diagnostics should work as before. Pairing may still open the dashboard approval page.
5. Confirm historical records show no Canvas resume/missing-frame retry controls. Recapture a
   terminal historical job: a new stream job must appear with its saved schedule, retaining originals.
6. Manually test Start/Stop, pause/resume/cancel, interrupted downloads/uploads and then four workers
   within the shared 1 GiB staging budget. Use the existing OPFS memory acceptance procedure for
   actual browser RSS/throughput/disk measurements; these were not measured by this phase.

## Known limitations and pending work

Manual Chrome acceptance is outstanding. Browser/offscreen destruction still loses same-session
retained-media authority; OPFS cold startup purges old staging. Whole-request upload retries remain;
no byte-level resume or cross-session acquisition recovery was introduced. An unfinished historical
Canvas acquisition cannot continue: cancel it and queue a stream replacement. Existing historical
records still participate in duplicate prevention until explicitly cancelled. Historical screenshot
regeneration requires valid retained images or a verified archive; unique missing content cannot be
reconstructed. A single backend process remains the supported deployment.

No live memory/throughput or real YouTube success claim. Stop for user feedback; do not begin 9.8.
