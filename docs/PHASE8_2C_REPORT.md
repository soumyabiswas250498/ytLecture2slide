# Phase 8.2C — Stabilization, Security, and Non-Blocking PDF Report

Date: 2026-11-29 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

## 1. Issues resolved

1. **IndexedDB screenshot storage removed**: Eliminated local `lecture-capture-poc` IndexedDB outbox, `offscreen.html`/`offscreen.ts`, and `fake-indexeddb`. Verified no pending `capture_jobs` or `capture_frames` existed in local `storage/database/app.db` or Docker `/data/database/app.db` before removal. Extension workers now capture JPEG quality 85 bytes in memory, upload directly to `/api/v1/capture/workers/{worker_id}/jobs/{job_id}/screenshots`, wait for acknowledgment, and release the buffer immediately.
2. **Extension-side orchestration removed**: Removed local job queue (`jobs.ts`), local state machine (`state.ts`), local controller/schedule generation (`controller.ts`), offscreen watchdog alarms, and PDF/metrics controls from `popup.html`/`popup.ts`.
3. **Legacy `/api/v1/capture-poc/*` API removed**: Removed all `/api/v1/capture-poc/*` routes, `PocCaptureJobView`, `PocCaptureStatus`, `to_poc_status`/`from_poc_status`, `CaptureUpdate`, and `CaptureService.create`/`update`. Preserved existing `chrome-capture-poc` storage directory and historical DB tables.
4. **Management endpoints secured**: Added `CAPTURE_ADMIN_TOKEN` (32+ chars, required distinct from `CAPTURE_PAIRING_KEY` when `CAPTURE_ENABLED=true`) protecting all job management, PDF generation/download, metrics, and `GET /api/v1/capture/admin/workers` monitoring endpoints. Added `Origin`/`Referer` cross-origin CSRF rejection (`403`), production HTTPS enforcement for remote hosts/CORS origins (`403`/`ValidationError`), and per-IP sliding-window rate limiting (`429`) on `POST /api/v1/capture/register`.
5. **PDF generation bottleneck eliminated**: Moved lossless PyMuPDF generation onto a dedicated single-worker `ThreadPoolExecutor` (`max_workers=1`). `POST /workers/{worker_id}/jobs/{job_id}/complete` now validates all frames, releases the worker assignment, persists `status="generating_pdf"`, enqueues PDF generation, and returns immediately so the worker can claim the next video. Interrupted `generating_pdf` jobs with valid frames automatically resume on `recover_on_startup()`.

## 2. Architectural changes

- `backend/app/core/config.py`: Added `capture_admin_token` (`SecretStr`), distinctness check against `capture_pairing_key`, and production HTTPS validation for non-loopback CORS origins.
- `backend/app/api/capture.py`: Consolidated onto `/api/v1/capture`, added `require_admin`, `_PairingRateLimiter` (per `app.state`), `POST /register`, and `GET /admin/workers`.
- `backend/app/services/capture.py`: Added `_pdf_executor`, `_pdf_futures`, `_enqueue_pdf_generation`, `_run_pdf_generation`, `shutdown()`, and automatic `generating_pdf` recovery in `recover_on_startup()`.
- `backend/app/main.py`: Removed legacy `capture_poc` router inclusion and added `capture_service.shutdown()` in `lifespan` teardown.

## 3. Files and dependencies removed

- Removed extension files: `extension/offscreen.html`, `extension/src/offscreen.ts`, `extension/src/persistence.ts`, `extension/src/persistence.test.ts`, `extension/src/jobs.ts`, `extension/src/jobs.test.ts`, `extension/src/state.ts`, `extension/src/controller.ts`, `extension/src/controller.test.ts`, `extension/src/browser.ts`.
- Removed extension dependency: `fake-indexeddb` from `extension/package.json` and `extension/package-lock.json`.
- Removed manifest permissions: `offscreen` and `alarms` in `extension/vite.config.ts`.

## 4. Security verification

Verified in `backend/tests/test_capture_security_and_pdf.py` and `backend/tests/test_capture.py`:
- Missing token, worker installation token, pairing key, and wrong token all receive `401` on all 11 management endpoints.
- Admin token cannot be used on worker endpoints (`/workers`, `/workers/register` -> `401`).
- Cross-origin `Origin: https://evil.example` on management requests is rejected with `403`.
- `app_env="production"` rejects non-loopback `http://` CORS origins at startup (`ValidationError`) and non-loopback `http://` management requests (`403`).
- >5 failed pairing attempts on `POST /api/v1/capture/register` trigger `429 Too Many Requests`.

## 5. PDF concurrency benchmarks

Measured with `backend/.venv` against `create_app()` using 1280×720 JPEG quality 85 frames while worker `w2` concurrently sent heartbeats and screenshot uploads during PDF generation:

| Screenshots | `/complete` latency | Background PDF duration | PDF size (bytes) | Concurrent heartbeat p50 / max | Concurrent upload p50 / max |
| --- | --- | --- | --- | --- | --- |
| 300 | 13.39 ms | 1,811.49 ms | 305,014 | 2.32 ms / 395.71 ms | 8.02 ms / 858.38 ms |
| 500 | 21.02 ms | 2,951.57 ms | 500,157 | 2.36 ms / 545.88 ms | 7.25 ms / 819.50 ms |

## 6. Actual automated test results

- Backend `uv run pytest`: **170 passed, 0 failed**.
- Backend `uv run ruff check .` & `uv run ruff format --check .`: **All checks passed** (72 files).
- Backend `uv run mypy app tests`: **Success: no issues found in 57 source files**.
- Extension `npm test -- --run`: **40 passed** (5 Vitest files), `eslint .`, `prettier --check .`, `tsc --noEmit`, and `vite build` all passed.
- Frontend `npm test -- --run`: **41 passed** (9 Vitest files), `eslint .`, `prettier --check .`, `tsc -b`, and `vite build` all passed.

## 7. Remaining limitations

- Local `storage/database/app.db` remains at its pre-Phase 8.2B revision; Docker `/data/database/app.db` is at `d9e2f3a4b5c6 (head)`.

## 8. Acceptance criteria status

- IndexedDB screenshot storage removed: **Met**.
- Extension-side orchestration removed: **Met**.
- Legacy POC API removed: **Met**.
- Backend owns all durable processing state: **Met**.
- Management endpoints secured: **Met**.
- PDF generation does not block capture workers: **Met**.
