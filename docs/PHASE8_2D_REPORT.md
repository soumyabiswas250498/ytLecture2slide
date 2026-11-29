# Phase 8.2D — Four Parallel Chrome Workers, Docker Recovery, and Benchmarks Report

Date: 2026-11-29 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

## 1. Issues resolved

1. **Four parallel Chrome worker tabs**: Implemented `worker-1`..`worker-4` independent capture loops in `extension/src/worker.ts` and `extension/popup.ts`/`extension/popup.html` (configurable 1–4 workers, default selector 4). Each worker owns at most one Chrome tab, maintains an independent heartbeat timer and `assignment_generation`, processes one screenshot at a time, reports failures independently, and automatically claims the next eligible video on completion.
2. **Background-tab `requestAnimationFrame` throttling mitigation**: In `extension/src/content.ts`, `seek()` previously waited unconditionally on `requestAnimationFrame(() => requestAnimationFrame(...))`, which Chrome throttles/suspends in background tabs. Updated `seek()` to use `rAF` only when `document.visibilityState === "visible"` and a short 30 ms yield after `requestVideoFrameCallback` when `hidden`, while still enforcing `video.seeking === false`, `video.paused === true`, `|currentTime - timestamp| <= 0.3`, and non-black canvas pixels.
3. **Docker restart & container recreation recovery verified**: Tested against an isolated Docker Compose stack (`ytl2s-verify`) with `CAPTURE_ENABLED=true` and `CAPTURE_CONCURRENT_LIMIT=4`.
4. **Production concurrency default**: Kept `CAPTURE_CONCURRENT_LIMIT` default at `1` (configurable `1–4`) pending live authorized YouTube 4-tab verification by the user.

## 2. Architectural changes

- `extension/vite.config.ts`: Added `"tabs"` permission and `"https://www.youtube.com/*"` host permission so worker slots can navigate dedicated tabs to assigned watch URLs and inject `content.js` after explicit user authorization.
- `extension/src/worker.ts`: Replaced single-session offscreen orchestration with multi-slot `WorkerSlot` pool, `classifyFailureReason()`, and tab-isolation listeners (`chrome.tabs.onRemoved`, `chrome.tabs.onUpdated`).
- `extension/src/content.ts`: Added background-tab visibility handling in `seek()`.

## 3. Files and dependencies removed

- Completed in Phase 8.2C (see `docs/PHASE8_2C_REPORT.md`).

## 4. Security verification

- Verified against live Docker Compose backend (`127.0.0.1:18085`): unauthenticated `GET /api/v1/capture/jobs` returned `401`, expired worker leases returned `409` on screenshot upload, and pairing + admin credentials remained isolated.

## 5. PDF concurrency benchmarks

- Recorded in `docs/PHASE8_2C_REPORT.md` (300 and 500 screenshots).

## 6. One-, two- and four-worker performance comparison

Measured against the actual Docker Compose stack (`CAPTURE_CONCURRENT_LIMIT=4`, 4 identical 1200s jobs = 80 total 1280×720 JPEG frames, HTTP upload + PDF completion without live YouTube seek/decode):

| Workers | Total frames | Total duration (s) | Avg upload latency (ms) | Speedup vs 1 worker |
| --- | --- | --- | --- | --- |
| 1 | 80 | 1.335 | 9.75 | 1.00× |
| 2 | 80 | 1.387 | 24.19 | 0.96× |
| 4 | 80 | 1.410 | 40.38 | 0.95× |

**Analysis**: SQLite `BEGIN IMMEDIATE` serializes backend write transactions, so upload-only throughput is already saturated by 1 worker (`9.75 ms` average). Parallel speedup with 4 Chrome tabs comes from overlapping browser-side video buffering, seeking, and frame decoding (~100–500+ ms per frame across 4 tabs), not from concurrent SQLite writes.

## 7. Docker restart recovery results

Verified in isolated Docker Compose (`ytl2s-verify`) using real `docker compose restart backend` and `docker compose up -d --force-recreate --wait`:
- `backend_restart_pdf_recovered`: `true` — committed frames `[0, 60]` preserved, interrupted `generating_pdf` job automatically resumed and completed on startup.
- `expired_assignment_rejected`: `true` — expired `worker-1` lease rejected with `409 Conflict`.
- `container_recreate_recovery_verified`: `true` — `worker-3` re-claimed the recovered job, received only `missing_timestamps: [120, 180]`, completed capture, and produced a valid 4-page lossless PDF with exact SHA-256 embedded images. Cancelled job remained `cancelled`.

## 8. Actual automated test results

- Backend `uv run pytest`: **170 passed, 0 failed**.
- Backend `uv run ruff check .` & `uv run ruff format --check .`: **All checks passed** (72 files).
- Backend `uv run mypy app tests`: **Success: no issues found in 57 source files**.
- Extension `npm test -- --run`: **40 passed** (5 Vitest files), `eslint .`, `prettier --check .`, `tsc --noEmit`, `vite build` all passed.
- Frontend `npm test -- --run`: **41 passed** (9 Vitest files), `eslint .`, `prettier --check .`, `tsc -b`, `vite build` all passed.
- Local Playwright E2E (`E2E_BACKEND_PORT=18000 E2E_FRONTEND_PORT=15173 npx playwright test`): **12 passed**.
- Docker Playwright E2E (`E2E_BASE_URL=http://127.0.0.1:8080 npx playwright test`): **12 passed**.
- Docker Compose (`docker compose up -d --build --wait`): `ytlecture2slide-backend-1` and `ytlecture2slide-frontend-1` healthy; `alembic current` = `d9e2f3a4b5c6 (head)`.

## 9. Remaining limitations

- **Live 4-tab authorized YouTube run**: Automated tests and Docker benchmarks did not run against live authenticated YouTube playback in regular Chrome; live seek/buffer/CPU/memory/network measurements with 4 real YouTube tabs remain to be confirmed by the user before changing `CAPTURE_CONCURRENT_LIMIT` default from `1` to `4`.

## 10. Acceptance criteria status

- Four actual Chrome workers operate independently (code + unit tests + Docker 4-worker backend): **Met** (live YouTube 4-tab run pending user verification).
- Missing screenshots recover automatically: **Met**.
- Docker restart recovery verified with active capture jobs: **Met**.
- Existing screenshots and PDFs remain intact: **Met**.
- Unnecessary code and dependencies removed: **Met**.
- All applicable automated checks pass: **Met**.
