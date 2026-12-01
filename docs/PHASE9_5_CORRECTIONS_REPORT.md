# Phase 9.5 — Manual testing corrections

Date: 2026-11-30. Scope: Phase 9.5 only.

## Implementation

- Active errors are limited to failed, retrying and intervention states. Successful acquisition/upload
  attempts clear local errors; successful synchronization clears synchronization errors. Dashboard
  control errors reset when execution state changes. Backend retry counters/history remain intact.
- Videos and Processing Jobs share an icon-only **View Logs** action for stream jobs.
  Unqueued video rows show an honest empty history without issuing a job-log request. The centred,
  scrollable modal includes all recorded attempts/recaptures for the YouTube identity, job IDs,
  severity, stage and dated local HH:MM:SS timestamps with timezone. Cursor pages contain 100 events;
  **Copy Logs** retrieves every page, including previous attempts.
- Lifecycle events are written transactionally alongside job changes: creation, assignment,
  preparation/download/upload transitions/results, failure/retry codes, commands, validation,
  extraction completion/count, verified PDF completion and source cleanup. Progress-only writes
  produce no events. Unknown exception text is replaced with `processing_failure`; fixed safe
  codes are allowlisted. No titles, media URLs, tokens, cookies or upstream exception text enter
  execution events. Pre-migration events are not reconstructed.
- Current-stage progress uses transfer metrics only for matching download/upload stages, extraction
  frame counts for extraction, PDF progress during generation, and indeterminate progress otherwise.
  Both dashboard pages show transfer size/percent/speed/ETA. Irrelevant historical metrics are hidden.
- The popup has one contextual Start/Stop control, observed stopped/starting/idle/active/draining/
  disconnected states, disabled conflicting transitions, persisted selection and selected/backend/
  effective/active counts. Backend limits receive an explanation. Diagnostic logs are collapsible.
- Paired offscreen controllers send authenticated availability while stopped as well as running.
  Dashboard waiting reasons use backend queue state, retry deadlines and fresh non-revoked
  installation availability. Heartbeats expire using `CAPTURE_LEASE_TIMEOUT_SECONDS` (default 45 s).
  Dashboard polling updates messages automatically. No additional job states were introduced.

## Architecture, API and dependencies

Modular monolith retained; no dependencies added. Domain lifecycle projection and transactional SQL
persistence are separate. Additive migration `b3c4d5e6f7a8` adds `stream_events` and
`stream_availability`; existing job/media/configuration/pairing records are not rewritten.

- Administrator `GET /api/v1/stream/jobs/{job_id}/logs?after=0&limit=100` returns
  `{items:[{id,job_id,at,severity,stage,message}],next_cursor}`. `at` is Unix seconds; results cover
  all recorded stream jobs sharing that video's identity, ordered by event ID/time of recording.
  Limit: 1–200. No cursor means the last page.
- Installation-authenticated `PUT /api/v1/stream/availability` accepts selected_workers (1–4),
  effective_capacity (0–4), active_workers (0–4), enabled. Server supplies heartbeat time and clamps
  capacity to its configured ceiling. Revoked installations cannot refresh availability.
- Dashboard jobs add `waiting_reason` and `active_error`; original failure fields remain compatible.

Acquisition, QUIC diagnostics, retry timing/budgets, media memory limit, FFmpeg and PDF engines remain
unchanged. Start/Stop still controls local admission only; existing assignments drain under backend
commands and leases.

## Four parallel downloads investigation

Production environment: download capacity **1**, supported maximum **4**, no saved dashboard capacity
override. The extension admits min(selected workers, backend capacity); selecting four alone cannot
produce four assignments at capacity one. Automated backend tests exercise four simultaneous claims
and a blocked fifth. Controller tests exercise four isolated downloads and four uploads/receipts.
Offscreen tests exercise selected/backend capacity clamping and safe drain.

Integrated controller ticks slots with Promise.all; sessions use unique assignment identities.
Session preparation uses one attesting iframe at a time, then releases admission while download
continues. The standalone POC also uses a single pending resolver and allows four active downloads.
The integrated application additionally retains complete Blobs until durable upload confirmation and
shares one 512 MiB budget across partial and complete media. The standalone POC collects chunks per
active download without this shared budget. Four large lectures can exhaust the integrated budget;
this is an existing safety bound, not evidence of an orchestration defect.

No confirmed orchestration defect was found. Capacity and memory limits were not increased. Live
parallelism requires the user test below; automated results do not prove four real YouTube transfers.

## Verification

| Check | Actual result |
| --- | --- |
| Full backend Pytest | 286 passed; five existing SWIG warnings |
| Final availability clamp/revocation + migration/history regressions | 4 passed after the final clamp change |
| Full frontend Vitest | 89 passed / 17 files |
| Full extension Vitest | 287 passed / 29 files |
| Ruff lint + format | Passed; 101 Python files formatted |
| Strict mypy | Passed; 101 source files |
| Frontend/extension ESLint + Prettier + strict TypeScript | Passed |
| Frontend production and extension/offscreen/content builds | Passed |
| Docker backend/frontend build and migration | Passed |
| Deployed readiness and database integrity | localhost:8080 HTTP 200; SQLite integrity `ok` |
| Deployed frontend assets and log endpoint | Current asset served; log endpoint HTTP 200; older job history empty |
| Diff whitespace | `git diff --check` passed |

Regression coverage includes retry error recovery and history retention, no progress-event flood,
server-side persistence across repository reopening, recapture aggregation, log pagination/copy,
empty histories, stage-specific metrics, worker transitions/drain/staleness, stopped availability,
backend capacity clamping, heartbeat expiry and revoked-installation exclusion. The isolated migration
test verifies automatic backup integrity and byte-for-byte older payload preservation with zero
fabricated events. Synthetic MP4/WebM integration asserts upload receipt, validation, extraction,
PDF verification and cleanup events. Existing four-worker, media retention and retry tests pass.

Nonfatal existing diagnostics: jsdom navigation/NaN warnings, Rollup annotations, frontend >500 kB
bundle warning and SWIG deprecations. Initial schema/UI expectation failures and lint/type errors
were corrected; no tests were removed or weakened.
Browser tools, browser automation, Playwright and live YouTube testing were not used, as requested.
Tests use mocked workers and isolated synthetic local media. No tests were removed or weakened.

## Data preservation and deployment

Before migration, verified backup:
`/data/database/backups/app.2065135455a54e2f9b5550a95aa66a9a.db` (`PRAGMA integrity_check = ok`).
Migration reached `b3c4d5e6f7a8`; the automatic migration backup is also retained at
`/data/database/backups/app.d599245f980e4540af5b8bcb7b15a734.db`. Backend/frontend were rebuilt
with Docker Compose against the same volume at `http://127.0.0.1:8080`; both containers are healthy.
Post-deployment comparisons against the verified backup match all videos, jobs, frames, settings
and pairing-request rows. Installation identity/token/status are preserved; only normal authenticated
polling advanced `last_seen_at`. No lifecycle events were fabricated for existing terminal jobs.

Pre-deployment counts: 26 videos, 22 jobs (14 completed, 5 failed, 3 cancelled), one installation,
two settings rows; no active assignments. Existing Alembic backup protection also runs before the
forward migration. The existing application-data volume must be retained.

## Manual verification — user only

1. Let existing Chrome-held downloads/uploads finish, then reload the existing unpacked
   `extension/dist/` installation, retaining its profile and pairing. Refresh
   `http://127.0.0.1:8080`. Do not clear connection or remove application data.
2. With workers stopped and the acquisition queue running, queue an authorized video. Both dashboard
   pages should say **Waiting for workers to start**. Popup should say **Workers stopped**. Close/
   reopen popup and restart Chrome to verify selected count persists.
3. Start workers. Observe starting, then running idle/active. Stop during an assignment: new claims
   cease, current assignments finish, and stopping becomes stopped only after drain.
4. Disconnect the extension yourself while jobs are waiting. After the configured heartbeat timeout
   (45 s by default), plus the next dashboard poll, verify **Waiting for extension connection**.
   Reconnect and verify the message updates. Check queue pause and retry/recovery messages too.
5. Retry an existing recoverable failure through dashboard controls. Confirm active error disappears
   on successful retry/stage transition. In **View Logs**, verify earlier failure, new attempt,
   validation, extraction, PDF verification and cleanup. Reopen after backend restart to confirm
   persistence. Original pre-migration events should be absent, explicitly not invented.
6. Verify download/upload metrics switch to indeterminate validation, then extracted/total frames,
   then PDF progress and completed output. Preview the PDF and screenshots. Verify Copy Logs contains
   dated HH:MM:SS, timezone, stage, severity and distinct job IDs across recapture attempts. Use Next/
   Previous for histories exceeding 100 recorded events.
7. Only after steps 1–6 pass: record original download capacity; set dashboard download capacity to
   four (within maximum four), select four extension workers and start. Queue four authorized videos
   whose combined video-only media fits the existing 512 MiB budget. Allow session preparation to
   run sequentially. Capture overlapping `downloading` intervals for four distinct assignments,
   popup selected/backend/effective/active counts, four durable uploads and four verified PDFs.
   Retain per-video execution logs and collapsible **Copy Full Logs** diagnostics. Restore original
   capacity afterward. If four overlapping downloads are not observed, supply those logs and stop;
   do not change networking, retries or memory limits.

## Acceptance, limitations and pending work

Issues 1–5 implemented and automated checks passed; deployed for manual review. Issue 6 investigated using
source and automated tests; live four-download demonstration remains pending user evidence.
Older missing events cannot be recovered. Execution history covers stream jobs; preserved legacy
Canvas history remains in its existing workflow. Raw exception details are intentionally excluded
from durable execution events; existing safe diagnostics remain available. Popup stale observations
become disconnected after 15 s; backend availability expires separately under its configured lease
window. UI layout and real extension/restart/parallel behavior require the user's manual test.
No Phase 9.6 work, Canvas removal, commit, push or merge. Stop for user feedback after this report.

## Files

Created:
- `backend/app/domain/stream_history.py`
- `backend/migrations/versions/b3c4d5e6f7a8_stream_execution_history.py`
- `backend/tests/test_stream_corrections.py`
- `extension/src/worker-status.ts`, `extension/src/worker-status.test.ts`
- `frontend/src/features/capture/execution-logs.tsx`, `execution-logs.test.tsx`, `execution-log-format.ts`
- `docs/PHASE9_5_CORRECTIONS_REPORT.md`

Modified:
- Backend stream API, dashboard domain, capture SQL models, stream repositories/controller.
- Backend foundation schema expectations and synthetic stream pipeline assertions.
- Extension popup HTML/CSS/logic/tests, status contract, background status, offscreen heartbeat/tests,
  and controller error clearing.
- Frontend stream API schemas, Videos rows, shared stream controls and regression tests.
- `README.md`, `PLANS.md`, `CHANGELOG.md`, `ARCHITECTURE.md`.

Generated ignored outputs: `extension/dist/`, `frontend/dist/`; no generated artifacts committed.

## Subsequent user-requested fresh reset — 2026-11-30

After delivery, the user explicitly requested clearing backend storage and database. A verified
SQLite snapshot was exported outside Docker to
`/tmp/ytlecture2slide-reset.tF4ZJw/app-before-reset.db` (permissions 0600). This is a database-only
backup; deleted media is not included, and temporary-directory retention is not guaranteed.

Removed only this Compose project's `ytlecture2slide_application-data` volume and recreated the
services from the tested images. Fresh schema migrated to `b3c4d5e6f7a8`. Verified zero channels,
videos, jobs, frames, installations, pairing requests, PDF generations, pipeline runs, execution
events and availability rows; zero stored media files; SQLite integrity `ok`; localhost:8080
readiness HTTP 200. Deployment `.env` and source/build files remain unchanged.

No application code, architecture or dependencies changed for this operation. Only this report was
updated. Verification used read-only database/media assertions and HTTP readiness; development test,
lint and type-check reruns were unnecessary for a data-only reset. Fresh-start criteria satisfied.
Pending user action: refresh dashboard, use extension **Clear Connection**, then reconnect and approve
pairing. Earlier data-preservation evidence above describes the deployment before this explicit reset.
