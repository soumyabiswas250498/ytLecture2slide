# Phase 8.2B — Backend-Controlled Job Orchestration Report

Date: 2026-11-29 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

## 1. Architecture changes

- Extended the existing `CaptureService` modular monolith (`backend/app/services/capture.py`) rather than introducing a competing capture pipeline or external broker (Redis/Celery).
- Added `backend/app/services/capture_recovery.py` for reusable missing-frame detection (`inspect_job_frames`), bounded chronological instruction batching (`select_instruction_batch`), and per-timestamp exponential-backoff retry calculation (`compute_retry_update`).
- Moved job state ownership, deterministic schedule generation, worker registration/leases, missing-frame calculation, retry policy, automatic lossless PDF generation, and startup recovery into the Python backend backed by SQLite `BEGIN IMMEDIATE` transactions.
- Kept production `CAPTURE_CONCURRENT_LIMIT` default at `1` while supporting up to `4` concurrent workers (`CAPTURE_MAX_WORKERS=4`).

## 2. Database changes

Added Alembic revision `d9e2f3a4b5c6` (`backend/migrations/versions/d9e2f3a4b5c6_capture_orchestration.py`, down revision `c8a1b2c3d4e5`):

- Altered `capture_jobs` via `batch_alter_table`:
  - Made `owner_id` and `request_id` nullable so backend-queued jobs can exist prior to worker assignment while preserving existing installation-owned POC jobs.
  - Added `video_id` (nullable FK to `videos.id`, `ON DELETE SET NULL`), `youtube_video_id`, `status`, `assigned_installation_id`, `assigned_worker_id`, `assignment_generation`, `lease_expires_at`, `created_at`, and `updated_at` with indexes.
  - Backfilled existing `capture_jobs` rows from their JSON `payload` (normalizing legacy `"ready"` to `"queued"`).
- Added `capture_workers` (`installation_id`, `worker_id` PK; `assigned_job_id` `UNIQUE` FK to `capture_jobs.id` with `ON DELETE SET NULL`; `status`, `last_heartbeat_at`, `lease_expires_at`, `assignment_generation`, `last_error`, `created_at`, `updated_at`).
- Added `capture_frame_retries` (`job_id`, `timestamp` PK; `attempt_count`, `last_failure_reason`, `failure_category`, `next_retry_at`, `retryable`, `exhausted`, `updated_at`).
- Preserved `capture_installations`, `capture_frames`, and all historical tables/data.

## 3. API contracts

New Phase 8.2B orchestration endpoints under `/api/v1/capture` (all gated by `CAPTURE_ENABLED`):

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/capture/health` | Open (local) | Orchestration configuration & defaults |
| `POST` | `/api/v1/capture/jobs` | Open (local) | Queue individual or bulk videos (`CreateCaptureJobsRequest`) |
| `GET` | `/api/v1/capture/jobs` | Open (local) | List durable job states (optional `status` filter) |
| `GET` | `/api/v1/capture/jobs/{job_id}` | Open (local) | Retrieve single job state, missing timestamps, retry states |
| `POST` | `/api/v1/capture/jobs/{job_id}/pause` | Open (local) | Pause job and release worker assignment |
| `POST` | `/api/v1/capture/jobs/{job_id}/resume` | Open (local) | Return `paused`, `awaiting_user_action` (with `access_confirmed=true`), or `failed` job to `queued` |
| `POST` | `/api/v1/capture/jobs/{job_id}/cancel` | Open (local) | Cancel job and release worker assignment |
| `POST` | `/api/v1/capture/jobs/{job_id}/retry-frames` | Open (local) | Reset retry state for selected or all failed timestamps |
| `POST` | `/api/v1/capture/jobs/{job_id}/pdf` | Open (local) | Generate or retry lossless PDF without recapturing frames |
| `GET` | `/api/v1/capture/jobs/{job_id}/pdf` | Open (local) | Download generated `capture.pdf` |
| `POST` | `/api/v1/capture/workers/register` | Bearer token | Register installation worker slot (max `CAPTURE_MAX_WORKERS`) |
| `GET` | `/api/v1/capture/workers` | Bearer token | List workers for installation |
| `POST` | `/api/v1/capture/workers/{worker_id}/claim` | Bearer token | Atomically claim oldest eligible `queued` job |
| `POST` | `/api/v1/capture/workers/{worker_id}/heartbeat` | Bearer token | Renew worker and job lease |
| `GET` | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/instructions` | Bearer token | Retrieve bounded chronological batch of eligible missing timestamps |
| `PUT` | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/screenshots` | Bearer token | Upload raw `image/jpeg` bytes (idempotent, atomic, resolution/timestamp validated) |
| `POST` | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/failures` | Bearer token | Report per-timestamp or job-level failure for centralized retry/intervention handling |
| `POST` | `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/complete` | Bearer token | Validate all expected timestamps and automatically generate + validate PDF |

Error responses use `{"error":{"code":"capture_error","message":"..."}}` (`401` invalid token, `404` disabled/not found, `409` conflict/expired lease/invalid transition, `413` upload too large, `415` non-JPEG Content-Type, `422` invalid metadata/dimensions/timestamp/duration).

## 4. Job state transitions

Supported states (`CaptureStatus`): `queued`, `assigned`, `capturing`, `retrying`, `paused`, `awaiting_user_action`, `generating_pdf`, `completed`, `failed`, `cancelled`.

All transitions are validated centrally by `validate_job_transition()` against `JOB_STATE_TRANSITIONS` in `backend/app/domain/capture.py`. Duplicate unfinished jobs for the same `youtube_video_id` are prevented in `create_jobs()`, exclusion keywords are enforced at both queue creation and worker claim, and videos with valid completed PDFs are skipped unless `regenerate=True`.

## 5. Worker assignment and lease design

- Each registered installation can register up to `CAPTURE_MAX_WORKERS` (4) independent worker slots.
- `capture_workers.assigned_job_id` has a database-level `UNIQUE` constraint, and `claim_job` runs inside SQLite `BEGIN IMMEDIATE`, guaranteeing at most one worker can claim a job even under concurrent races.
- Assignments carry a monotonically increasing `assignment_generation` and `lease_expires_at` (`now + CAPTURE_LEASE_TIMEOUT_SECONDS`, default 45s; heartbeat default 10s).
- Expired leases are recovered deterministically on startup and before worker/job operations: the worker is marked `offline`, its `assigned_job_id` is cleared, and unfinished jobs (`assigned`, `capturing`, `retrying`) return to `queued` with all committed screenshots preserved.
- Stale workers with expired or superseded `assignment_generation` receive `409 Conflict` on heartbeats, instructions, uploads, failure reports, and completion.

## 6. Missing-frame recovery implementation

- `inspect_job_frames()` checks every expected timestamp against `capture_frames` and verifies each JPEG file on disk (`verify_jpeg_file()` checks regular file, non-empty, JPEG SOI/EOI markers, and SHA-256 match).
- Missing or corrupted files are automatically included in `missing_timestamps = expected - valid_committed` and never marked complete.
- `select_instruction_batch()` returns missing timestamps in chronological order, excluding exhausted or backoff-delayed timestamps, bounded by `CAPTURE_INSTRUCTION_BATCH_SIZE` (default 10).
- Progress is computed strictly from `len(valid_committed) / len(timestamps) * 100`.

## 7. Files created, modified and removed

Created:
- `backend/app/services/capture_recovery.py`
- `backend/migrations/versions/d9e2f3a4b5c6_capture_orchestration.py`
- `backend/tests/test_capture_orchestration.py`
- `docs/PHASE8_2B_REPORT.md`

Modified:
- `backend/app/core/config.py`
- `backend/app/domain/capture.py`
- `backend/app/infrastructure/capture_models.py`
- `backend/app/infrastructure/capture_images.py`
- `backend/app/repositories/capture.py`
- `backend/app/services/capture.py`
- `backend/app/api/capture.py`
- `backend/app/main.py`
- `backend/tests/test_foundation.py`
- `.env.example`
- `README.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`

Removed: None (all Phase 8.1A compatibility code is retained until Phase 8.2C).

## 8. Removed code and dependencies

- No new Python, frontend, or extension dependencies were added.
- Legacy POC inline schedule/state handling in `CaptureService` was refactored into the unified `CaptureService` + `capture_recovery.py` pipeline without duplicating pipelines.

## 9. Four-worker simulation results

Verified in `test_four_simulated_workers_hundreds_of_timestamps_and_restart_recovery` (`backend/tests/test_capture_orchestration.py`):
- 4 simulated workers (`tab-1`..`tab-4`) with `capture_concurrent_limit=4` claimed 4 independent 6,060-second jobs (101 timestamps each, 404 total timestamps).
- Out-of-order uploads, duplicate uploads, worker lease crash (`tab-1` expired after 50 frames), and interrupted `generating_pdf` (`tab-2` after 50 frames) were simulated across a full FastAPI `create_app` restart.
- All 4 jobs recovered their 50 committed frames without recapture, fetched only remaining missing timestamps via `/instructions`, and produced valid 101-page lossless PDFs with exact SHA-256 embedded images.

## 10. Restart recovery results

Verified in both `test_capture_survives_application_recreation` (POC) and `test_four_simulated_workers_hundreds_of_timestamps_and_restart_recovery`:
- `CaptureService.recover_on_startup()` recovers expired worker leases, orphaned active worker jobs, and interrupted `generating_pdf` jobs (transitioning them to `failed` while retaining all committed screenshots for PDF regeneration).

## 11. PDF generation verification

- `complete()` on `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/complete` verifies completeness against disk + DB, serializes PDF generation with `threading.Lock` (concurrency 1), embeds original JPEG bytes with `PyMuPdfGenerator` (`compression="lossless"`), validates page count and dimensions, and marks `completed` only after atomic publication.
- Simulated `PdfError` during `complete()` transitions the job to `failed` while retaining all JPEGs on disk, and `POST /api/v1/capture/jobs/{job_id}/pdf` regenerates the PDF without recapturing frames.

## 12. Actual automated test results

- Backend `uv run pytest`: **175 passed, 0 failed** (including 22 `test_capture.py` POC compatibility tests, 10 `test_capture_orchestration.py` tests, and 20 `test_foundation.py` tests).
- Backend `uv run ruff check .`: **All checks passed** (0 errors).
- Backend `uv run ruff format --check .`: **71 files already formatted**.
- Backend `uv run mypy app tests`: **Success: no issues found in 56 source files**.
- Frontend `npm test -- --run`: **41 passed** (9 Vitest files).
- Frontend `npm run lint` / `npm run format:check` / `tsc -b` / `npm run build`: **All passed**.
- Extension `npm test -- --run` / `tsc --noEmit` / `npm run build`: **49 passed** (7 Vitest files) + strict TS + Vite production build passed.
- Local Playwright E2E (`E2E_BACKEND_PORT=18000 E2E_FRONTEND_PORT=15173 npx playwright test`): **12 passed**.
- Docker Playwright E2E (`E2E_BASE_URL=http://127.0.0.1:8080 npx playwright test`): **12 passed**.

## 13. Docker verification

- `docker compose up -d --build --wait`: both `ytlecture2slide-backend-1` and `ytlecture2slide-frontend-1` built and reached `Healthy`.
- `docker compose exec -T backend /app/.venv/bin/alembic current`: `d9e2f3a4b5c6 (head)`.
- Data persistence across `docker compose up -d --force-recreate --wait` verified via channel creation, container recreation, readback, and cleanup.

## 14. Remaining compatibility code

- `/api/v1/capture-poc/*` routes and `PocCaptureJobView` in `backend/app/api/capture.py` and `backend/app/domain/capture.py` (mapping `"queued"` <-> `"ready"` etc.) remain to keep the Phase 8.1A Chrome extension (`extension/src/contracts.ts`) functional until Phase 8.2C. Scheduled for removal in Phase 8.2C.
- Extension IndexedDB outbox and offscreen orchestration remain untouched until Phase 8.2C.

## 15. Known limitations

- Effective default `CAPTURE_CONCURRENT_LIMIT` remains `1` until Phase 8.2D validates 4 actual parallel Chrome capture tabs.
- New `/api/v1/capture/*` job-management endpoints (create, list, pause, resume, cancel, retry-frames, pdf) are unauthenticated local endpoints matching `/api/v1/videos` and `/api/v1/channels`; worker endpoints require the installation Bearer token.
- Live 4-tab Chrome capture is not part of Phase 8.2B and was verified via 4 simulated backend workers.
