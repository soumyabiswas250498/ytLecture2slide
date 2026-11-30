# Phase 9.3 — Complete Video Transfer to Backend

Date: 2026-11-30. Implementation and offline verification delivered. Backend/proxy deployed at
http://127.0.0.1:8080; extension built under `extension/dist/`. One user-operated live download/upload is now verified (see follow-up below); broader live
control/recovery/concurrency testing remains user-assisted. Jobs stop at `uploaded`; no Phase 9.4 processing was implemented.

## Implementation and architectural decisions

- Reused `StreamService`, existing pairing/installation authentication, worker leases/generations,
  backend commands, queue capacity, retry budgets and acquisition/retention engine.
- Added raw-body `PUT /api/v1/stream/workers/{worker_id}/jobs/{job_id}/media` using installation
  Bearer authentication. Required query fields: `assignment_generation` (positive integer),
  `size` (positive integer bytes), `sha256` (64 lowercase hex characters). Response: authoritative
  `StreamJob`, with `status: uploaded` and `receipt_id` only after verified durable storage.
  One complete HTTP request per attempt; no multipart/chunk protocol or full Python body buffer.
- `StreamUploadService` separates storage/recovery from routes. Stream writes, verification, publication and assignment checks run
  in the thread pool. Assignment, worker, installation revocation and generation are rechecked
  on streamed writes and before publication. Upload requires the backend `uploading` stage;
  paused/cancelled/stale/unauthorized assignments cannot certify receipt.
- Server-generated UUID filenames, per-job filesystem locks and content matching prevent
  duplicate active transfers/collisions. A separate short filesystem lock serializes disk
  reservations/publication so concurrent uploads fit even an exact combined quota.
- Size and SHA-256 must match the complete stream. Files are fsynced and atomically renamed;
  an atomic fsynced JSON receipt precedes `StreamService.acknowledge_media_receipt()`, which
  commits the receipt/status and releases the slot transactionally. No database migration was
  needed: the manifest bridges the filesystem/SQLite crash window using the existing job receipt.
- Restart removes abandoned `.part`, `.reserve` and `.receipt` files, verifies durable manifests
  and reconciles eligible receipts. Existing verified files are preserved when paused, cancelled
  or awaiting renewed authority. A rename-before-manifest crash preserves the verified file;
  an authorized retransmission verifies/reuses it without replacing it or creating another video.
- Added administrator-only `GET /api/v1/stream/jobs/{job_id}/media`; it rehashes stored media and
  returns receipt ID, job/installation/worker/generation, size and checksum. CLI `receipt JOB_UUID`
  uses this read-only verification endpoint. Missing/unreconciled/corrupt media is reported honestly.
- Offscreen workers wait for backend upload authorization, hash at most bounded slices and send
  the original retained Blob directly with XHR. Native upload events supply independent byte,
  percentage, speed and ETA metrics while ordinary polling maintains heartbeat/control authority.
  Download metrics remain separate. Popup shows active transfer metrics and stage/overall/ETA
  durations in HH:MM:SS. HTTP failure codes become bounded failure reasons in backend reports.
- Pause/cancel aborts uploads; resume/retry restarts a complete request using the same Blob.
  Backoff/budgets remain exclusively backend-owned. Pause resets upload progress, preserving
  download metrics. Lost HTTP receipt responses recover through polling; validated HTTP receipts
  release memory even if the next poll fails. Lost download-completion responses also recover.
  Both success paths release retained media and make the worker available for another assignment.
- Four backend-controlled workers remain supported. The shared logical 512 MiB download/retained
  media budget is unchanged. No Downloads-directory copy, IndexedDB cache or full-video JS copy.

## Storage and configuration

Existing Docker `application-data` volume is reused:

- `/data/stream-videos/temporary`: incomplete bodies, reservations, manifest staging and lock files.
- `/data/stream-videos/{job_uuid}.video`: verified complete media; extension is an opaque storage
  suffix, not a format conversion.
- `/data/stream-videos/{job_uuid}.json`: durable media receipt. Back up this directory with SQLite.

Lock files persist intentionally to avoid inode races. Verified videos/receipts are never deleted
by this phase; preserve them until a future PDF pipeline safely completes.

| Setting | Default | Purpose |
| --- | ---: | --- |
| `STREAM_MAX_UPLOAD_BYTES` | 536870912 | Maximum individual video |
| `STREAM_STORAGE_MAX_BYTES` | 10737418240 | Verified media plus active reservations |
| `STREAM_MIN_FREE_DISK_MB` | 500 | Disk free-space floor |
| `STREAM_UPLOAD_IDLE_SECONDS` | 30 | Maximum wait for another body segment |

Startup validates typed settings. Quota/free-space failures return 507; oversize returns 413;
size/checksum mismatch returns 422; conflicts/stale/blocked assignments return 409;
invalid/missing installation authentication returns 401. Disconnect/idle interruption returns 408.
The extension retains the original media on transfer failure and reports it for backend scheduling.
Nginx disables request buffering for stream routes; the backend enforces configured body limits.

## Files created and modified

Created:

- `backend/app/services/stream_upload.py`
- `backend/tests/test_stream_upload.py`
- `extension/src/stream/{sha256,sha256.test,upload,upload.test}.ts`
- `docs/PHASE9_3_REPORT.md`

Modified:

- `backend/app/api/stream.py`, `backend/app/core/config.py`, `backend/app/main.py`
- `backend/app/services/stream.py`, `backend/tests/test_stream_control_cli.py`
- `extension/src/api.ts`, `extension/src/popup.ts`
- `extension/src/stream/{contracts,controller,controller.test}.ts`
- `.env.example`, `docker-compose.yml`, `frontend/nginx.conf`, `scripts/stream_control.py`
- `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`

Dependencies added: **none**. Existing FastAPI/Pydantic, standard-library hashing/filesystem locks
and browser Blob/XHR APIs suffice. Bounded SHA-256 avoids WebCrypto's full-input buffer requirement;
it is checked against platform SHA-256 across padding and 1 MiB boundaries.

## Verification and actual results

- Backend full suite: **261 passed**, five existing PyMuPDF/SWIG deprecation warnings.
- Upload-specific coverage: **20 tests** covering complete receipt/slot release, duplicate/lost
  acknowledgment, four simultaneous transfers at exact quota, size/checksum limits, authentication,
  stale generations, pause/cancel/interruption, disconnect/idle timeout, storage/free-space failure,
  failed publication, revocation, restart cleanup/reconciliation, orphan file reuse and retained
  download retry. Existing full suite covers Canvas/history and orchestration regression behavior.
- Extension: **213 passed / 24 files**. New coverage includes original-Blob identity, one native
  request, authenticated size/checksum/generation, progress, abort/rejection, independent workers,
  pause/resume/cancel, backend retry waiting, no repeat acquisition, missing retention, receipt
  memory release, lost receipt responses and lost download-completion responses.
- Frontend: **55 passed / 12 files**; existing JSDOM navigation/NaN diagnostics remain nonfatal.
- Backend Ruff lint/format and strict mypy: passed (90 files). CLI strict mypy: passed.
- Extension/frontend ESLint, Prettier, strict TypeScript and production builds: passed.
  Existing Rollup Zod annotation warnings and frontend bundle-size warning remain.
- Docker Compose config, both image builds, healthy deployment, `nginx -t` and Alembic schema
  check: passed. Proxy root/readiness/health returned 200; unauthenticated proxy upload returned 401.
- Production-image offline smoke: four complete synthetic transfers, SHA-256 receipts, `uploaded`
  states and idempotent retries passed with a disposable temporary database, not user jobs.
- `git diff --check`: passed. No native Chrome, live YouTube or Playwright/browser session operated.
  No commit, push or merge. Generated builds remain ignored by Git.

## Deployment and preservation

Rebuilt backend and frontend proxy and recreated them with Compose, without removing volumes.
Current capacity/configuration and stream queue settings were preserved; no automatic capacity
increase or operator job control was performed.

Verified pre-deployment SQLite backup:
`/data/database/backups/app.phase9_3.20261130T093617Z.db` (`PRAGMA integrity_check: ok`).
No migration was required; Alembic remained at the existing head.

Database audit preserved all 13 job identities, 297 frame records, channels/videos, pairing
credentials and configuration. Canvas rows and other historical tables matched the backup.
The connected old extension continued heartbeats: installation `last_seen_at`, the active stream
lease and worker heartbeat/lease/update timestamps changed as expected. These runtime renewals
are not data loss. Four worker records remained present. Offline test jobs were not inserted into
the deployed database; all synthetic tests used isolated temporary databases.

## Manual testing instructions

1. Reload the existing unpacked `extension/dist/` in Chrome; keep its existing installation/pairing
   and backend URL `http://127.0.0.1:8080`. Reload loses old ephemeral Blobs. A retained-media job
   whose Blob is gone reports `media_missing`; backend reacquisition uses its existing retry budget.
2. From the repository root, use `python3 scripts/stream_control.py jobs` and `queue status`.
   CLI prompts for the administrator token unless `CAPTURE_ADMIN_TOKEN` is already exported.
   Resume an eligible existing job with `control JOB_UUID resume`; avoid duplicate unfinished jobs.
   For a new authorized downloadable video, run `create VIDEO_ID "Lecture title"`, then
   `queue running`. The extension supplies execution only; operator commands come from backend.
3. Observe `preparing → downloading → downloaded → uploading → uploaded`, separate transfer
   metrics and retained bytes. `uploaded` is the stop condition; `completed` must not appear.
4. During upload run `control JOB_UUID pause`, wait for `paused`, then `control JOB_UUID resume`.
   The HTTP transfer restarts at zero; the downloaded Blob/bytes stay retained. No new acquisition
   should appear in **Copy Full Logs** while that Blob exists.
5. Run `python3 scripts/stream_control.py receipt JOB_UUID` after upload. It must return a durable
   receipt with size/checksum matching the rehashed backend file. Retained extension bytes should
   fall and the worker should claim the next eligible assignment.
6. On a separate authorized test job, interrupt connectivity or restart the backend during upload.
   After reconnection, backend backoff should govern retry from the retained complete Blob.
   If receipt committed before interruption, polling should release memory without another file.
   Use explicit `control JOB_UUID retry` only for an eligible failed job; exhausted budgets are
   intentionally not reset. Use `cancel` on another active test to verify abort/partial cleanup.
7. To test four workers, explicitly set backend `capacity 4`, then supply four distinct eligible
   authorized jobs whose combined active/retained media fits 512 MiB. Restore the desired capacity
   afterward. Offline coverage establishes concurrency behavior, not live throughput or Chrome RSS.
8. For failures, export **Copy Full Logs** and inspect `jobs`; do not delete verified `.video` files
   to free space. Inspect the configured quota/free-space floor and backend logs for storage errors.

## Acceptance, limitations and pending work

Assigned implementation and offline acceptance checks pass. Jobs reach `uploaded` with verified,
durable backend files and released slots. Live downloadable-media acquisition/transfer success
remains **unverified** until the user performs the steps above; synthetic data verifies transport,
not media decoding or permission to acquire any specific video.

Retention remains ephemeral across extension/offscreen/browser reloads; missing media is reported
honestly. Upload retries resend the complete body; byte-level resumption is unsupported. SHA-256
uses bounded temporary buffers beyond the logical retained-media budget; no Chrome RSS benchmark
was performed. Startup/admin receipt verification rehashes files incrementally and can take time
with large stored collections. Single-backend-process Docker deployment is the supported lifecycle;
multiple application instances sharing this volume are not an accepted deployment mode.

A crash between file rename and manifest creation may require an authorized retransmission to
reconcile the preserved video. Paused/cancelled/expired manifest receipts stay preserved until
eligible reconciliation/operator review. Corrupt stored files are never silently acknowledged or
deleted; corrupted local receipt metadata can require operator repair. File-integrity validation
is size/SHA-256 only; native format/processing validation belongs to Phase 9.4.

Pending: user-assisted manual acceptance. FFmpeg/FFprobe, screenshots, PDF generation, full stream
dashboard, Canvas removal and Phase 9.4 remain deferred pending explicit approval.


## User-assisted live upload and popup follow-up — 2026-11-30

User supplied a popup screenshot and trace for job `f8c05bdd-6636-49ac-a1e7-5a56723b3cbf`.
Trace records upload start at 09:56:58.516 UTC, acknowledgment at 09:56:59.043 UTC and retained
Blob release at 09:56:59.047 UTC. This is one successful user-operated live acquisition/transfer;
the agent did not operate Chrome or YouTube.

Read-only backend verification rehashed the complete 116,724,688-byte file successfully:

- Receipt: `810ecd86-4c08-4b52-b680-8aa28fb33b17`.
- SHA-256: `46c15d3e084d64dcdb8394c199b7aed593f0c79104cf4a967f8525b068b3d60b`.
- Job: `uploaded`; worker lease released. Trace/screenshot show retained memory 0 B.

Fixed the stale Phase 9.2 footer in `extension/popup.html`. Updated `extension/src/popup.ts`
to show `uploaded` in the finished card and accessible progress label; stopped speed/ETA/stage
counters are omitted from that summary. Backend progress retains its last execution stage by
contract; presentation uses the authoritative uploaded status. Added regression coverage in
`extension/src/popup.test.ts`. Updated README, roadmap, changelog and this report.

No architecture, API, dependency, schema or backend deployment change. Verification:
**214 extension tests passed / 24 files**, ESLint, Prettier, strict TypeScript, production/content
builds and diff whitespace checks passed. Existing Zod build annotation warnings remain.
Backend tests were not repeated for this presentation-only change; actual stored-file SHA-256
verification passed. Rebuilt `extension/dist`; reload to see corrected text, without reuploading.

Acceptance: one live happy path verified, superseding earlier blanket live-unverified statements
in this report. Remaining limits: user-provided trace is bounded/truncated; it does not establish
four-worker live throughput, pause/resume/cancel or restart/failure behavior. Those manual cases
remain pending. No further phase, commit, push or merge was performed.
