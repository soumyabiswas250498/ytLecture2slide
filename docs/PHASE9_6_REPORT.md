# Phase 9.6 — Recovery, stability and resource optimization

Scope: local reliability and resource work only. No Chrome tools, browser automation, YouTube
requests, new features, Canvas removal, commits, pushes, merges or Phase 9.7 work.

## Implementation and decisions

- Retained the modular monolith, SQLite transactions, existing worker identity/generation/lease
  authorization, filesystem locks and native processing. No dependencies, migrations, UI changes
  or public request-contract changes.
- Upload publication durably stages receipt metadata before media rename. Recovery verifies the
  complete body/source and reconciles both rename windows and a missing SQLite acknowledgment.
  Already published media can recover after lease expiry without reacquisition. Pause/cancel state
  survives; pending pauses become satisfied during reconciliation. Revoked installations and
  mismatched ownership remain blocked. This recovery authority has no worker HTTP endpoint.
- Malformed, orphan, conflicting and symlink receipts no longer abort all startup recovery.
  They are preserved with job-scoped warnings. Locked active uploads are skipped. Incomplete
  bodies without recovery manifests can be removed; potentially complete staged bodies survive
  publication errors and corrupt metadata, count toward quota, and await recovery/operator repair.
- Extraction rehashes the immutable source receipt, then reuses committed successful full-decode
  metadata. Missing/damaged JPEGs are re-extracted; complete verified schedules go directly to PDF.
  Stage timeouts restart per execution attempt so downtime does not immediately fail recovery.
  Pending PDF/JPEG/PNG cleanup is idempotent. Committed PDFs are fully verified before source
  deletion, including recovery after source unlink but before the cleanup database commit.
- Extension releases retained media when assignment authority disappears and detaches XHR handlers
  after completion/failure/abort. Expired-generation conflicts preserve backend-reusable retained
  media. Same immutable Blobs reuse weakly held SHA-256 digests across full-request upload retries.
- Diagnostic pending entries now obey byte and count bounds. Slow storage coalesces flushes into
  one in-flight snapshot instead of an accumulating chain. Existing acquisition chunks, readers,
  timers, iframe/object-URL teardown and bounded transport registries were reviewed and preserved.
- **Budget remains 1 GiB**, explicitly confirmed by the user during this phase. The brief's
  512 MiB reference predates the earlier approved increase recorded in PLANS.md. No limit increase
  was introduced. This is a logical download/retention limit, not a browser RSS guarantee.
- Docker logs now rotate at configurable `DOCKER_LOG_MAX_SIZE=10m`, `DOCKER_LOG_MAX_FILES=3`
  per service. Application logs retain their existing 5 MB × 4 rotation. Database backups,
  execution-event history, screenshots, PDFs and failed/cancelled source media are not purged.

Existing status/video/worker-lease indexes and SQL-filtered processing selection were reviewed;
no measured query bottleneck justified another index or migration. Existing progress/heartbeat
write throttles, state-aware dashboard polling and separate processing capacity were preserved.
Four-worker transfer and worker isolation remain covered offline; acquisition/QUIC behavior is
unchanged. Default processing capacity was not raised.

## Measured performance and controlled stability

Same isolated workload before/after: synthetic 121-second, 320×180, 2 fps MP4/WebM; interruption
before frames at 60 and 120 seconds, then final resume through PDF verification and cleanup.
Measured with `time.perf_counter()` in `test_resume_benchmark`, using local native FFmpeg.

| Fixture | Before final resume | After final resume | Before total | After total |
| --- | ---: | ---: | ---: | ---: |
| MP4 | 0.3423 s | 0.1227 s | 0.7560 s | 0.4178 s |
| WebM | 0.2312 s | 0.1081 s | 0.6228 s | 0.3737 s |

These are single paired fixture observations, not statistical estimates or live Chrome throughput.
The final resumed attempt's full validation calls fell from **1 to 0**; source SHA-256 verification
and frame/PDF integrity checks remain. Reproduce after timings with:
`cd backend && uv run pytest -q -s tests/test_recovery_stability.py -k resume_benchmark`.

Other deterministic resource checks:

- 1,000 four-worker retention cycles (4,000 small Blobs): budget exhaustion rejected, accepted
  media preserved, logical bytes return to zero after every cycle. No Chrome heap/RSS claim.
- 200 concurrent diagnostic flush requests while storage is blocked: two writes, final latest
  bounded history retained, only one snapshot in flight.
- Two uploads of the same 1 MiB Blob: two bounded slice reads total, checksum reused; upload
  callbacks detached. Original Blob remains the request body; no full-video JS buffer added.
- 100 repeated lost-ack uploads: exactly one job, worker, media file and receipt; no partial or
  reservation accumulation. Existing tests also cover four simultaneous uploads at exact quota.

## Automated validation

| Check | Actual final result |
| --- | --- |
| Backend full Pytest | **328 passed**, five existing SWIG deprecation warnings |
| Final upload regressions | **29 passed** |
| Extension Vitest | **346 passed / 31 files** |
| Frontend Vitest | **124 passed / 18 files** |
| Ruff lint / formatting | Pass, 114 files formatted |
| Strict mypy | Pass, 111 source files |
| Extension/frontend ESLint and Prettier | Pass |
| Extension/frontend TypeScript and production builds | Pass; `extension/dist` rebuilt |
| Docker Compose validation and both image builds | Pass |
| Deployed backend/frontend health and Nginx syntax | Pass, both healthy at http://127.0.0.1:8080 |
| Live protected route/method denial checks | **80/80 return 401** without credentials |
| Live readiness/login/CSP and authenticated channels/videos/PDF library reads | Pass |
| Live hidden environment/database/storage paths | 404 |
| SQLite integrity, normalized table digests and 310 media hashes | Pass |
| Git whitespace validation | Pass |

Tests use isolated databases and synthetic media. Restart coverage includes live/expired download assignments, interrupted bodies, durable
receipt publication windows, fresh executors at validation/extraction/PDF/cleanup, long downtime,
corrupt receipts, retained-media loss, source corruption, duplicate exclusion and cancellation.
Security regressions include sessions, CSRF, administrator/installation separation, revocation,
worker ownership, stale generations, symlinks, path traversal and upload/storage limits.

No Playwright or other browser automation ran, as required. Remaining routine tool warnings:
PyMuPDF/SWIG deprecations, Zod build annotations and frontend bundle size.

## Deployment and preservation

Verified pre-deployment SQLite backup:
`/data/database/backups/app.9f915c5568ae4dcebf1f740990f19a01.db`.
SQLite integrity was `ok`. Existing volume, private environment, credentials and configuration
were retained. Both Docker images were rebuilt and services recreated on the same volume.
Post-deployment SQLite integrity is `ok`; all **310** original media files match their original
SHA-256 digests, with zero added/removed media files. All table counts and normalized row digests
match (only ordinary installation/worker/availability liveness timestamps were excluded).
Job states remain **5 completed, 16 cancelled, 1 failed**; 288 frames, 26 videos, three channels,
four workers, one installation, one administrator session and 230 execution events remain.

## Manual acceptance — user operated

1. Reload the existing `extension/dist` unpacked entry, preserving pairing/storage/preferences.
   Confirm backend connection and existing PDFs/screenshots; begin with one worker.
2. Use a separate authorized short lecture. Restart the backend during download and upload.
   Confirm live leases reconnect; expired leases follow backend backoff. Interrupted HTTP bodies
   resend from zero. A committed receipt releases extension media without another acquisition.
3. Restart Chrome or allow service-worker suspension. Confirm pairing/preferences persist and
   offscreen recreation reconnects. Lost volatile media must report missing media honestly; the
   backend decides retries. A service-worker-only wake should preserve a live offscreen Blob.
4. Interrupt validation, extraction, PDF generation and cleanup on disposable test jobs. Confirm
   verified source reuse, existing JPEG preservation, one frame row per timestamp, one PDF, and
   eventual cleanup only after verified PDF publication. Check failed/cancelled media remains.
5. Disconnect backend temporarily; test pause/resume/cancel and a revoked test installation.
   Confirm no unauthorized uploads or autonomous retries; restore/re-pair deliberately as needed.
6. After single-worker acceptance, manually test four distinct authorized videos within the
   shared 1 GiB budget. Record Chrome Task Manager RSS, throughput, CPU/disk and backend logs.
   Budget exhaustion should fail cleanly without evicting accepted media. Restore desired capacity.
7. Sign out and verify protected APIs/media reject access; sign in and confirm previews/history.
   Leave the homelab running for an operator-observed soak and review disk/log growth.

## Files created and modified

Created: `backend/tests/test_recovery_stability.py`, `docs/PHASE9_6_REPORT.md`.

Modified:

- Backend: `backend/app/services/stream.py`, `stream_processing.py`, `stream_upload.py`;
  `backend/tests/test_stream_upload.py`.
- Extension: `extension/src/stream/controller.ts`, `controller.test.ts`, `media.test.ts`,
  `trace-store.ts`, `trace.test.ts`, `upload.ts`, `upload.test.ts`.
- Deployment/docs: `.env.example`, `docker-compose.yml`, `README.md`, `PLANS.md`, `CHANGELOG.md`,
  `docs/OPERATIONS.md`. Generated ignored extension/frontend builds were rebuilt; no generated
  files or database/media were added to Git.

## Acceptance status

| Area | Status |
| --- | --- |
| Recovery, duplicate prevention, conservative cleanup and backend authority | Implemented; synthetic regressions pass |
| Resource fixes and measured processing optimization | Delivered; fixture measurements above |
| Existing authentication, authorization, storage limits and UI | Preserved; regression checks pass |
| Database backup, healthy deployment and media/history preservation | Verified |
| Updated extension, operations documentation and manual instructions | Delivered |
| Real Chrome restart/RSS/throughput, four-worker performance, prolonged server soak | Pending user manual acceptance |

## Limits and pending work

Ephemeral browser media does not survive offscreen/browser destruction. Upload byte-level resume
is unsupported. Corrupt/orphan recovery metadata, conflicting media, revoked-owner receipts and
legacy media lacking any receipt require operator review; files are preserved. Startup rehashes
uncompleted receipt media and can be slow with a large retained collection. Single backend process
remains the supported deployment; independently running backends on one volume are unsupported.
Historical screenshots/PDFs/backups/execution-event rows can grow and require deliberate retention.
Synthetic bounded workloads do not establish multi-day uptime, real power-loss durability, Chrome
RSS or four-worker live performance. Hard container kills during real media work and all browser
acceptance remain manual. No automatic historical-media deletion was introduced.

Implementation/offline acceptance and deployment are delivered; manual acceptance remains pending.
Stop for user feedback. Phase 9.7 remains unstarted.
