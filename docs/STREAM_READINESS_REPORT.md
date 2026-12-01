# Missing duration and recording readiness — completion report

Date: 2026-11-30

## 1. Implementation summary

Finished recordings can download when the selected format omits duration. The extension resolves
finite positive duration from the selected format, another format of the same video, then fresh
video-level seconds. It verifies video identity and detects explicit active, upcoming and post-live
processing indicators. Historical livestream origin alone does not block acquisition.

Readiness checks back off for 5, 10, 20, then at most 30 minutes over a persisted 12-hour window.
Each deferral releases its worker without consuming normal failure retries. Waiting survives restart
and pause/resume; cancellation prevents future checks. Expiry stops automatic attempts with an
explanation; manual retry opens a new window while retaining ordinary failure counts. Successful
complete downloads clear waiting metadata. EOF, container, duration, known byte-count and backend
media checks remain mandatory, as does verifying PDF generation before source cleanup.

## 2. Files created and modified

Created:

- `backend/app/domain/stream_readiness.py`
- `backend/tests/test_stream_readiness.py`
- `extension/src/stream/readiness.ts`
- `extension/src/stream/readiness.test.ts`
- `frontend/e2e/stream-readiness.spec.ts`
- `docs/STREAM_READINESS_REPORT.md`

Modified for this task:

- Backend: `app/core/config.py`, `app/domain/stream.py`, `app/domain/stream_history.py`,
  `app/repositories/stream_dashboard.py`, `app/services/stream.py`.
- Extension under `src/stream/`: `acquisition.ts`, `acquisition.test.ts`,
  `acquisition-recovery.test.ts`, `controller.ts`, `controller.test.ts`, `failure.ts`,
  `session.ts`, `session.test.ts`, `types.ts`, `watch-page.ts`, `watch-page.test.ts`, `youtube.ts`.
- Frontend: `src/services/stream.ts`, `src/features/capture/stream-controls.tsx`,
  `src/features/capture/stream-controls.test.tsx`.
- Configuration/documentation: `.env.example`, `docker-compose.yml`, `README.md`,
  `ARCHITECTURE.md`, `CHANGELOG.md`, `PLANS.md`.

Several files already had user changes, including the untracked `stream_history.py`; those were
retained. Ignored production bundles in `extension/dist` and `frontend/dist` were built locally.
No commits or pushes were performed.

## 3. Architectural decisions

Backend scheduling remains authoritative, using existing `retrying`/`next_retry_at` behavior.
Dedicated readiness codes and a separate counter prevent exhausting ordinary download retries.
Optional job JSON fields `readiness_wait_started_at`, `readiness_deadline_at`, and
`readiness_check_count` default safely for older records. No new database migration is required.
The deadline is stored, so configuration changes do not extend an existing window. Existing
Zod/Pydantic validation and safe lifecycle history are reused. Stored discovery duration does not
establish recording readiness.

Docker and environment settings: `STREAM_READINESS_WINDOW_SECONDS=43200`,
`STREAM_READINESS_BASE_DELAY_SECONDS=300`, `STREAM_READINESS_MAX_DELAY_SECONDS=1800`.
All must be finite and positive; maximum delay must be at least the initial delay.

## 4. Dependencies

None added. No new service, downloader, paid API, OCR, or AI integration.

## 5. Tests executed and actual results

| Check | Actual result |
| --- | --- |
| Backend full `uv run --offline pytest -q` | 294 passed before six additional config/cancel cases were added |
| Final `pytest tests/test_stream_readiness.py -q` | 14 passed, including the six additions |
| Extension full `npm test` | 317 passed, 30 files |
| Final watch-page test after simplifying an error branch | 17 passed |
| Frontend full `npm test` | 94 passed, 17 files |
| Playwright `e2e/stream-dashboard.spec.ts` | 1 passed |
| Playwright `e2e/stream-readiness.spec.ts` | 1 passed |

Coverage includes real-SDK synthetic UMP acquisition with missing format duration and content length;
live/upcoming/processing and historical-stream detection; invalid duration; wrong video response;
worker release; persisted backoff; 12-hour expiry; restart; manual retry; pause/resume/cancel; normal
retry accounting; old payload compatibility; configuration validation; waiting UI; and existing
upload/validation/extraction/PDF/artifact flow.

Tests use mocks, synthetic media and isolated storage, without requiring live YouTube. Playwright
initially could not bind localhost in the sandbox, then passed with localhost-server permission.

## 6. Linting, type checking and builds

Backend Ruff check/format: passed (106 files at full format check). Mypy: passed, 103 source files,
including final readiness tests. Frontend and extension ESLint, TypeScript and Prettier: passed.
Both production builds passed. `git diff --check` passed.

Non-failing diagnostics: five PyMuPDF/SWIG deprecation warnings; existing jsdom navigation limitation;
third-party Zod annotation warnings; frontend bundle-size warning.

## 7. Acceptance criteria status

Implemented and verified: duration fallback; identity checks; explicit broadcast-state detection;
historical-stream support; 12-hour bounded scheduling; separate retry accounting; worker release;
restart persistence; expiry; manual retry; pause/resume/cancel; unknown transfer length; preserved
integrity checks; visible waiting status; typed configuration; compatible job defaults; documentation.
Live acceptance against the original two recordings remains unverified.

## 8. Known issues and limitations

Missing duration alone cannot establish that a video is live. YouTube may omit/change metadata;
actual downloading depends on a complete recording being available. Active broadcast recording is
outside this change. Checks require the connected extension, workers and queue to be running;
offline/paused time still counts toward expiry. Expiry applies when the backend next evaluates jobs.
A valid acquisition already underway is not aborted solely because an earlier waiting deadline
passes. Network/media failures retain existing bounded retry handling. Existing failed jobs are
not silently requeued.

## 9. Pending work

Deploy updated backend/frontend, reload the rebuilt extension, and explicitly retry the two
previously failed videos. Inspect fresh readiness diagnostics and the eventual verified media/PDF
result. No production deployment or modification of live jobs was performed. No further phase started.
