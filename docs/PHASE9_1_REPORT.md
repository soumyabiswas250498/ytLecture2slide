# Phase 9.1 — Backend-controlled stream orchestration

Date: 2026-11-30. Branch: `experiment/stream-download-capture`.
Status: implemented and verified within Phase 9.1 scope. Phase 9.2 awaits approval.

## Implementation and architecture

The backend owns state, queue eligibility, capacity, commands, retries and assignment authority.
Stream routes reuse the existing capture administrator/session/CSRF and installation authentication,
pairing and registration. Jobs and workers reuse `capture_jobs`/`capture_workers` and SQLite
`BEGIN IMMEDIATE` serialization. No parallel job tables, service, dependency or extension queue.

Additive migration `f9a1b2c3d4e5` adds indexed `processing_mode`, default `canvas`. Historical
payloads/frames/PDFs and migration history are preserved. Legacy job/dashboard/storage/PDF queries
exclude stream records. Existing Alembic startup creates and verifies a consistent SQLite backup
before upgrading an existing database; backup failure blocks migration. This phase migrated only
isolated test databases, never the deployed database or application volume.

The queue starts paused and persists its running flag in `app_settings.stream_queue_running`.
Shared assigned-worker counts enforce `CAPTURE_CONCURRENT_LIMIT` (default 1, range 1–4).
One assignment remains attached through download, upload and transient in-place retries.
Cancel immediately invalidates assignment mutations. The previous assignment may read/acknowledge
only its exact cancellation command. Pause retains its lease until acknowledgment or expiry;
acknowledgment changes execution status to paused. Requested desired state and actual state remain
separate. Expiry invalidates outstanding commands, increments generation and recovers safely.
Restart keeps valid live leases and reconciles expired/orphaned assignments on startup/polling.

Download-complete results carry an opaque installation-scoped `retained_media_id`. Upload retries
preserve it and the download progress; another installation cannot claim that media. Missing-media
reports let the backend schedule acquisition again within budget. Incomplete download resume
restarts preparation from zero. Byte-level acquisition resumption is explicitly unsupported.

Transient failures use existing backend failure classification and exponential backoff. Failure
counts survive pause/resume/restart; expired assignments consume the same budget. Permanent
failures stop automatically; intervention failures await explicit Resume. Explicit Retry can
revisit a failed job within its existing budget, with backend backoff; it never resets failures.
An exhausted job requires review and a new job, rather than unlimited retries of that record.

## Lifecycle and authority

Normal graph:

`queued → preparing → downloading → downloaded → uploading → uploaded → validating → extracting → generating_pdf → completed`

- Each nonterminal normal stage can pause, retry, fail, cancel or await user action.
- `queued → downloaded` is allowed only when claiming already-retained complete media.
- Paused resumes into queued/preparing/downloaded/uploading or its saved post-receipt stage.
- Retrying returns to queued/preparing/downloaded/uploading, or pauses/fails/cancels/awaits action.
- Awaiting user action can resume acquisition/upload, pause or cancel.
- Failed can retry or cancel. Completed and cancelled have no outgoing transitions.
- Equal-state reports are idempotent; invalid transitions return 409.

The definitive allowed-edge map is `app/domain/stream.py:TRANSITIONS`; application guards further
restrict individual edges based on assignment, desired state, media availability and backoff.
Workers report only preparing/downloading/downloaded/uploading execution. Downloaded requires a
completion result and retained-media token. Worker `upload_complete` cannot certify receipt and
returns 409. Workers cannot report validating/extracting/generating_pdf/completed.

`StreamService.acknowledge_media_receipt(...)` is an internal integration boundary with **no HTTP
route**. The future media-transfer service must verify the complete artifact, atomically publish
and fsync it, and durably record an idempotent receipt before invoking it. The controller validates
assignment/generation and active uploading state, stores the receipt, transitions to uploaded and
releases the slot in one transaction. Repeating the same receipt is idempotent. This method does
not implement artifact verification or transfer. Post-receipt pause/resume/cancel preserve the
saved stage and never assign the extension again. Downstream executors remain future work.

## REST contracts

Base: `/api/v1/stream`. Input objects reject unknown fields. Job IDs/request IDs are UUIDs.
Management uses existing administrator Bearer or session-cookie authentication; cookie mutations
require `X-CSRF-Protection: 1` and existing origin checks. Worker calls use installation Bearer.

| Method/path | Contract |
| --- | --- |
| `POST /jobs` | `{request_id,youtube_video_id,title,authorized:true}` → `StreamJob`; idempotent request identity; conflicting reuse/unfinished video rejected. |
| `GET /jobs?offset=0&limit=100` | Bounded response (limit 1–200), oldest first. |
| `GET /jobs/{job_id}` | Authoritative persisted job, desired state, command, lease, progress and retry state. |
| `POST /jobs/{job_id}/{start\|pause\|resume\|cancel\|retry}` | Individual control, returns job. No body required. |
| `POST /controls` | `{job_ids:[UUID,...],action}`; 1–200 IDs, deduplicated; atomic validation/mutation. |
| `GET /queue`, `PUT /queue` | Read or set `{running:boolean}`; pause blocks new assignments, keeps active work running. |
| `POST /workers/{worker_id}/claim` | Existing registered worker → instructions; assignment is idempotent for an occupied slot. |
| `GET /workers/{worker_id}/jobs/{job_id}/instructions?assignment_generation=N` | Poll desired state/commands/instructions; stale generations rejected. |
| `POST /workers/{worker_id}/jobs/{job_id}/reports` | `StreamReport` → instructions; empty execution body beyond generation is a heartbeat. |

Pair/register using unchanged `/api/v1/capture/pairing/*` and
`POST /api/v1/capture/workers/register` (`{worker_id}`), then use the stream polling/report routes.
A worker assigned to one mode must finish/release it before claiming the other mode.

`StreamReport` includes:

- Required `assignment_generation`; optional `command_id` acknowledges that exact pending command.
- Optional `progress`: `stage`, independent `download` and `upload` objects, each with `bytes`,
  optional `total_bytes`, `percent`, `bytes_per_second`. Known totals derive/validate percent;
  unknown totals keep percent null. Nonfinite/negative/inconsistent measurements are rejected.
- Optional progress `stage_elapsed_seconds`, `overall_elapsed_seconds`,
  `estimated_remaining_seconds`, `width`, `height`. Unknown values remain null.
- Optional `result`: `download_complete`, `upload_complete` (rejected authority), `failure`,
  `media_missing`; completion requires `retained_media_id`, failure requires `failure_reason`.

Instructions include job/assignment/generation/lease, desired state and command
(`id`, action, generation, requested/acknowledged/invalidated Unix timestamps), `next_stage`,
`retry_at`, heartbeat interval, `media_receipt_required:true`, `byte_resume_supported:false`.
No eligible assignment returns a null job with queue/capacity/eligibility reason.

Progress writes default to one snapshot per two seconds (`STREAM_PROGRESS_PERSIST_SECONDS`).
Stage/result/command changes persist immediately. Heartbeat/credential last-seen writes are
bounded by `CAPTURE_HEARTBEAT_INTERVAL_SECONDS`; every request still authenticates and validates
authority. Heartbeat interval must be shorter than lease timeout at startup. Progress GETs expose
the sampled durable snapshot. Unix timestamps and numeric second durations remain machine-readable;
HH:MM:SS formatting belongs to later UI integration. No ETA or speed is inferred.

## Files created/modified

Created:

- `backend/app/{domain,repositories,services,api}/stream.py`
- `backend/migrations/versions/f9a1b2c3d4e5_stream_orchestration.py`
- `backend/tests/test_stream_orchestration.py`
- `docs/PHASE9_1_REPORT.md`

Modified:

- `backend/app/core/config.py`, `backend/app/infrastructure/capture_models.py`, `backend/app/main.py`
- `backend/app/repositories/{capture,capture_dashboard,pdfs}.py`
- `backend/app/services/{capture,capture_storage}.py`
- `.env.example`, `docker-compose.yml`
- `README.md`, `ARCHITECTURE.md`, `REQUIREMENTS.md`, `PLANS.md`, `CHANGELOG.md`

Dependencies added: none. Existing FastAPI/Pydantic/SQLAlchemy/SQLite/Alembic tooling is sufficient.

## Verification and acceptance

- Full backend Pytest: **234 passed**, five existing PyMuPDF/SWIG deprecation warnings.
- Stream tests: **21 passed**, including transition matrix, atomic controls, four concurrent claims,
  default capacity, queue pause, duplicate prevention, separate progress, false-completion rejection,
  command ack/invalidation (including expired pending Resume), stale generations, restart,
  backoff/budget, upload retention,
  incomplete-download restart, receipt controls, authentication/revocation and Canvas isolation.
- Additive migration test: previous revision → head, unchanged historical job/frame payloads,
  default Canvas discriminator, verified pre-upgrade backup, SQLite integrity and Alembic check.
- Ruff check/format: passed; strict mypy: passed (87 source files).
- Docker Compose config: passed. Isolated backend image build: passed.
- Disposable no-network container: Alembic upgrade/check, app lifespan/readiness, unauthorized API
  rejection, four distinct HTTP worker assignments and Canvas query isolation passed.
- No frontend/extension source changes; those checks and live Chrome/media tests were not run.

Phase 9.1 acceptance is satisfied within its orchestration/contract scope. Simulated workers and
the trusted receipt fixture validate controller behavior, not real acquisition/media durability.

## Limitations and pending work

No acquisition engine, complete-video upload endpoint/storage, FFmpeg/FFprobe, extraction, stream
PDF executor, UI integration or standalone POC changes. Complete media tokens are contracts;
the future extension must implement retention/lookup and report missing media honestly. If its
owning installation never reconnects, retained-media jobs await that installation or explicit
operator cancellation/replacement. Default capacity remains 1 pending integrated verification.

Later integration must supply actual verified durable receipts and downstream execution/evidence;
this phase cannot produce a stream PDF or mark one completed. No production migration, deployment,
manual Chrome operation, commit, push or merge performed. The prior Canvas implementation and
media are preserved. Ready for Phase 9.2 implementation review; stop pending explicit approval.
