# Phase 8 Completion Report — Automated Pipeline, Scheduling and Storage Cleanup

Date: 2026-11-27  
Branch / State: Local workspace (uncommitted; ready for user acceptance)

---

## 1. Implementation Summary

Phase 8 connects all existing processing stages (discovery, eligibility evaluation, video acquisition, frame extraction, slide processing, PDF generation, PDF validation, and intermediate cleanup) into an unattended automated pipeline with persistent daily scheduling, startup recovery, and compact UI controls.

- **Pipeline Orchestrator (`backend/app/services/pipeline.py`)**: Coordinates `DiscoveryService`, `VideoExclusionService`, `VideoDownloadService`, `ExtractionService`, `SlideService`, `PdfService`, and `PipelineCleanupService` without duplicating stage logic. Rechecks video exclusion rules before every stage, reuses valid completed outputs, skips videos with already-valid PDFs unless `reprocess_existing=True`, isolates per-video failures, enforces disk-space thresholds (`min_free_disk_mb`), and supports graceful cancellation, bounded retries, and restart recovery.
- **Persistent Daily Scheduler (`backend/app/services/scheduler.py`)**: Uses APScheduler `BackgroundScheduler` + `SQLAlchemyJobStore` + timezone-aware `CronTrigger` (default `03:00` `Asia/Kolkata`, `coalesce=True`, `max_instances=1`, `misfire_grace_time=3600`). Settings persist in `app_settings` (`pipeline_settings`) and dynamically reschedule the job on update.
- **Validated Intermediate Cleanup (`backend/app/services/pipeline_cleanup.py`)**: Validates the published PDF via PyMuPDF (existence, non-empty, readability, page count, embedded image per page, and `source_slide_generation` match) under `media_lock` before removing managed intermediates (`download_dir`, `frame_dir/<video_id>`, `temp_dir/slides/<video_id>`). Sets explicit `cleaned` status (`DownloadStatus.CLEANED`, `ExtractionStatus.CLEANED`, `SlideState.status="cleaned"`, `videos.intermediates_cleaned=True`) while preserving PDFs, metadata, statistics, and logs.
- **Frontend Integration**: Implemented `ProcessingJobsPage` (`/jobs`), **Automation, Processing & Storage** settings on `SettingsPage` (`/settings`) using shared `Select`, `Switch`, and inputs, and `Process All Stages` in `UnifiedBulkToolbar` (`/videos`), plus `Cleaned` status badges.

---

## 2. Files Created and Modified

### Backend Created
- `backend/app/domain/pipeline.py`
- `backend/app/repositories/pipeline.py`
- `backend/app/services/pipeline.py`
- `backend/app/services/pipeline_cleanup.py`
- `backend/app/services/scheduler.py`
- `backend/app/api/pipeline.py`
- `backend/migrations/versions/b2c3d4e5f6a7_pipeline_runs_and_cleanup.py`
- `backend/tests/test_pipeline.py`

### Backend Modified
- `backend/pyproject.toml`, `backend/uv.lock` (added `apscheduler>=3.10,<4`)
- `backend/app/core/config.py`, `backend/app/core/errors.py`, `backend/app/main.py`
- `backend/app/domain/downloads.py`, `backend/app/domain/extraction.py`, `backend/app/domain/slides.py`, `backend/app/domain/videos.py`
- `backend/app/infrastructure/models.py`
- `backend/app/repositories/settings.py`, `backend/app/repositories/videos.py`
- `backend/app/services/discovery.py`, `backend/app/services/downloader.py`, `backend/app/services/exclusion.py`, `backend/app/services/extraction.py`, `backend/app/services/slides.py`, `backend/app/services/pdfs.py`
- `backend/app/api/settings.py`, `backend/app/api/videos.py`
- `backend/tests/test_foundation.py`, `backend/tests/test_slides.py` (replaced opt-in `PHASE6_REAL_DATA` skip with deterministic 1280×720 full-frame + JPEG 85 readability test)

### Frontend & Config Created/Modified
- `frontend/src/components/ui/switch.tsx`
- `frontend/src/services/pipeline.ts`, `frontend/src/services/settings.ts`, `frontend/src/services/videos.ts`, `frontend/src/services/extractions.ts`, `frontend/src/services/slides.ts`
- `frontend/src/features/jobs/processing-jobs-page.tsx`, `frontend/src/features/jobs/processing-jobs-page.test.tsx`
- `frontend/src/features/settings/settings-page.tsx`, `frontend/src/features/settings/settings-page.test.tsx`
- `frontend/src/features/videos/unified-bulk-toolbar.tsx`, `frontend/src/features/videos/videos-page.tsx`, `frontend/src/features/videos/extraction-controls.tsx`, `frontend/src/features/videos/slide-controls.tsx`
- `frontend/src/app.tsx`, `frontend/src/app.test.tsx`
- `frontend/e2e/pipeline.spec.ts`, `frontend/e2e/foundation.spec.ts`
- `docker-compose.yml`, `.env.example`, `README.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`

---

## 3. Architectural Decisions

1. **Orchestrator Composition**: `PipelineOrchestrator` delegates to existing stage services (`VideoDownloadService`, `ExtractionService`, `SlideService`, `PdfService`) and awaits their `Future` objects with `timeout=0.5` loops checking `cancel_event`, avoiding busy-waiting and duplicating worker pools.
2. **Explicit `cleaned` State**: Added `"cleaned"` to `DownloadStatus`, `ExtractionStatus`, and `SlideState.status` plus `videos.intermediates_cleaned` and `videos.intermediates_cleaned_at` so intentionally removed intermediates are never misreported as missing or failed, and reprocessing cleanly reacquires the source.
3. **Single-Owner Persistent Scheduler**: APScheduler `BackgroundScheduler` with `SQLAlchemyJobStore` (`apscheduler_jobs` table in SQLite) runs in-process with `coalesce=True`, `max_instances=1`, and `misfire_grace_time=3600`, backed by `PipelineRepository.create_run` active-run conflict checks (`409 Conflict` on overlapping runs).
4. **Non-destructive SQLite Migration**: `b2c3d4e5f6a7` uses `op.add_column` directly on `videos` instead of `batch_alter_table`, avoiding SQLite temporary table (`_alembic_tmp_videos`) collisions.

---

## 4. Automated Test & Quality Results

- **Backend Pytest**: `272 passed, 0 failed, 0 skipped` (`uv run pytest -q`). Includes `tests/test_pipeline.py` (E2E local video to PDF + cleanup, exclusion enforcement, failure isolation, corrupt PDF preserving intermediates, overlap 409 + cancellation, disk-space safeguard, scheduler timezone & persistence, restart recovery) and updated `tests/test_slides.py` full-frame + JPEG 85 readability test.
- **Backend Lint & Types**: `uv run ruff check .` (0 errors), `uv run mypy app migrations tests scripts` (`Success: no issues found in 87 source files`).
- **Alembic**: `uv run alembic upgrade head` (`b2c3d4e5f6a7 (head)`) and `uv run alembic check` (`No new upgrade operations detected.`).
- **Frontend Unit Tests**: `13` Vitest files, `61 passed` (`npm test`).
- **Frontend Quality & Build**: `npm run format:check`, `npm run lint` (0 errors, 0 warnings), `npm run typecheck` (`tsc -b`), `npm run build` (`vite build`) all passed.
- **Playwright E2E**: `15 passed` locally (`npm run test:e2e`) and `15 passed` against Docker Compose (`E2E_BASE_URL=http://127.0.0.1:8080 npm run test:e2e`).

---

## 5. Real-World Docker Verification

- **Live YouTube Discovery (`POST /api/v1/discovery/run`)**: Checked 3 active channels (`VSCE Academy`, `TWS Academy`, `BSSEI Competitive`), found 31 videos, skipped 21 existing, rejected 7 by duration (`<= 1200s`), deferred 3 livestreams, `api_requests_made=6`, `search_requests_made=3`, `duration_seconds=1.38s`, `errors=[]`.
- **Pipeline Execution & Cleanup (`Run #2`, `video_id=1`, `vqYNwaqFPJM`)**:
  - Reused existing valid outputs, validated the published 77-page PDF (`92,008,735` bytes, `GET /api/v1/pdfs/1/download` -> HTTP 200), and executed intermediate cleanup in `1.05s`.
  - **Cleanup Result**: Removed `1,404` intermediate files (`3,084,433,324` bytes / ~2.87 GiB reclaimed); `/data` volume usage dropped from `4.6G` to `1.7G`.
- **Scheduled Trigger Verification**: Temporarily set `scheduler_time` to `15:21` `Asia/Kolkata` via `PUT /api/v1/settings/pipeline`; APScheduler automatically triggered `Run #3` (`trigger_type="scheduled"`) at `2026-11-27T09:51:00.009401Z` (`15:21:00 IST`). Restored `03:00` `Asia/Kolkata` (`next_run_at="2026-11-27T21:30:00Z"`).
- **Container Recreation Persistence**: Verified `scheduler`, `runs` (`total=3`), and `pdfs` (`total=1`) survive `docker compose up -d --force-recreate --wait`.

---

## 6. Known Issues & Limitations

- **Unauthenticated YouTube `yt-dlp` Rate-Limiting / Bot Check**: During Docker `Run #1` (`video_ids=[1, 15, 2, 19, 3]`), `video_id=1` was skipped (valid PDF existed), `video_id=15` was excluded (`Math`), and `video_id=2` / `video_id=19` failed acquisition with `"Video unavailable or access restricted. Confirm permission and availability."` while per-video failure isolation continued cleanly to subsequent videos. Live YouTube acquisition inside Docker remains subject to YouTube's IP/authentication policies when no cookies/authorized session are supplied.
- **Phase 9 Deferred**: Dashboard summary consolidation remains scoped for Phase 9.

---

## 7. Stabilization & Real-World Verification Addendum (2026-11-27)

### 7.1 Download Failure Investigation & Fixes

- **Docker Toolchain Verified**: `yt-dlp 2026.11.23`, `yt-dlp-ejs` (installed), `Deno 2.5.6` (`/usr/local/bin/deno`), and `FFmpeg 5.1.9` verified inside `ytlecture2slide-backend-1`.
- **Root Cause Identified**:
  1. `YtDlpVideoDownloader` (`backend/app/infrastructure/ytdlp_downloader.py`) previously suppressed all `yt-dlp` error text without logging sanitized diagnostics and grouped authentication/bot-verification errors (`"Sign in to confirm you’re not a bot"`) under `"Video unavailable or access restricted"`.
  2. `PipelineOrchestrator._process_single_video` (`backend/app/services/pipeline.py`) unconditionally raised `_VideoStageFailure(..., retryable=True)` when `VideoDownloadService` ended in `DownloadStatus.FAILED`, causing permanent (`recoverable=False`) download failures to be retried 3 extra times (2s + 4s + 8s) in `Run #1` and `Run #3`.
- **Fixes Applied**:
  - Added `_sanitize_ytdlp_message` (redacting signed URLs/tokens) and structured warning logging in `ytdlp_downloader.py`, plus distinct classification for HTTP 429 rate limits (`recoverable=True`), temporary network errors (`recoverable=True`), HTTP 403/JavaScript challenges (`recoverable=False`), authentication/bot-verification requirements (`recoverable=False`), and unavailable/private/removed videos (`recoverable=False`).
  - Added `VideoDownloadService.is_failure_retryable(video_id)` (`backend/app/services/downloader.py`) and wired `PipelineOrchestrator` to avoid retrying permanent or already-exhausted download failures.
- **Live Diagnostic Evidence**:
  - At `10:01Z` (`15:31 IST`), `LLcAQROF7O4` (`VSCE Academy`), `8PfttsENYnI` (`BSSEI Competitive`), and `TeTaOJfGULM` (`VSCE Academy`) all resolved 720p MP4 (`format_id=398`), and `LLcAQROF7O4.mp4` (`170,413,384` bytes) downloaded cleanly in Docker.
  - At `10:12Z` (`15:42 IST`), during `Run #4` (`video_ids=[2, 19, 41]` across `VSCE Academy`, `BSSEI Competitive`, and `TWS Academy`), YouTube returned `ERROR: [youtube] <id>: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.` for all unauthenticated requests from this IP. `PipelineOrchestrator` recorded `"YouTube requires authentication or session verification for this video. Access restrictions are not bypassed."` with `is_retryable=false`, `retry_count=1` (zero wasted retries), and isolated failures cleanly across all 3 videos.

### 7.2 Three-Lecture Live Pipeline Status (Unmet Criterion)

- **Discovery & Eligibility**: Live `DiscoveryService.discover_all_channels(lookback_days=20)` found `85` videos across `VSCE Academy`, `TWS Academy`, and `BSSEI Competitive` (`28` new, `22` existing skipped, `33` duration-rejected, `2` livestreams deferred), identifying eligible non-Math `TWS Academy` lecture `mpTE2oBI5Lk` (`video_id=41`, `2044s`).
- **Unmet Criterion**: **Three fresh live YouTube end-to-end pipeline runs (`LLcAQROF7O4`, `8PfttsENYnI`, `mpTE2oBI5Lk`) could not complete video acquisition** because YouTube's unauthenticated bot-verification gate blocked all 3 videos from this IP at `10:12Z`. Per project rules, access restrictions were not bypassed.

### 7.3 JPEG Quality 85 Verification

- **Persisted Setting**: `GET /api/v1/settings/pdf` confirmed `compression="compact"` (JPEG quality 85) and `default_compression="compact"`.
- **Real-Lecture Generation**: Generated an 86-page PDF via `PyMuPdfGenerator` from the 86 real full-frame `1280×720` PNG slides in `/data/phase6-evaluation-final` (`vqYNwaqFPJM`, `BSSEI Competitive`).
  - **File size**: `19,202,684` bytes (`18.31 MiB`) vs. `92,008,735` bytes (`87.75 MiB`) for the 77-page lossless PNG PDF (~80% reduction).
  - **Embedded encoding & geometry**: PyMuPDF inspection confirmed `creator="ytLecture2slide (compression=compact)"`, `1` embedded image per page, all `jpeg` at `1280×720` (no cropping, no downscaling), landscape pages with dedicated footer (`Timestamp: HH:MM:SS`, `Page N / M`).
  - **Visual Readability**: Inspected rendered pages `1`, `15`, and `45` against original PNG `slide_00015.png`. Bengali text (including conjuncts and matras), English text, numerical values, and yellow handwritten annotations/underlines remained sharp and fully legible with minimal expected JPEG 85 ringing around high-contrast thin strokes.

### 7.4 Real-World Docker Restart Recovery & Cleanup Safety

- **Restart Recovery Bug Found & Fixed**: During initial Docker graceful restart testing (`Run #5`, `docker compose restart backend` during `extracting`), `ExtractionService.recover()` re-enqueued extraction before `PipelineOrchestrator.recover()` ran, causing `PipelineOrchestrator` to call `start()` on an already-active extraction (`"Frame extraction is queued or running for this video."`) and mark `run_video` as `"cancelled"` on shutdown. Fixed `PipelineOrchestrator` (`backend/app/services/pipeline.py`) to preserve `"running"` state on shutdown and attach to existing active stage `Future`s (`downloader`, `extractor`, `slide_service`, `pdf_service`) on recovery.
- **Verified Graceful & Abrupt Recovery in Docker** (using isolated synthetic `1280×720` 600s MP4 `test_rec_01`, `video_id=51`):
  - **Graceful `SIGTERM` (`docker compose restart backend`) during `extracting` (`Run #6`)**: Backend restarted in `4.72s`, logged `"Resuming interrupted pipeline run after application restart."`, completed without duplicate runs, generated & validated PDF, and cleaned `316` intermediate files (`82,922,915` bytes).
  - **Abrupt `SIGKILL` (`docker compose kill -s SIGKILL backend` + `docker compose up -d --wait`) during `processing_slides` (`Run #7`)**: Automatically recovered on startup, completed without duplicate jobs, and cleaned `304` intermediate files (`81,345,058` bytes).
- **Cleanup Safety & Existing PDF Integrity**:
  - Repeated `POST /api/v1/pipeline/videos/51/cleanup` returned idempotent `cleaned=True, deleted_files=0, freed_bytes=0`.
  - Existing 77-page lossless PDF for `video_id=1` (`vqYNwaqFPJM`, `92,008,735` bytes) remained intact and downloadable (`HTTP 200`) throughout all tests.
  - Temporary `test_rec_01` DB records and PDF were removed after verification.

### 7.5 Scheduler Verification

- Verified `GET /api/v1/pipeline/scheduler` returns `enabled=True`, `frequency="daily"`, `time="03:00"`, `timezone="Asia/Kolkata"`, `next_run_at="2026-11-27T21:30:00Z"`.
- Verified `apscheduler_jobs` contains exactly `1` row (`daily_pipeline_run`) across restarts and `docker compose up -d --force-recreate --wait` (no duplicate scheduled jobs).

### 7.6 Regression Test & Quality Results (After Final Edit)

- **Backend Pytest**: `275 passed, 0 failed, 0 skipped` (`uv run pytest -q`), including new tests in `tests/test_downloader.py` (`test_ytdlp_error_classification_and_log_sanitization`) and `tests/test_pipeline.py` (`test_permanent_async_download_failure_not_retried_by_pipeline`, `test_restart_recovery_attaches_to_already_recovering_extraction`).
- **Backend Lint, Types & Migrations**: `uv run ruff format --check .` (`87` files), `uv run ruff check .` (0 errors), `uv run mypy app migrations tests scripts` (`87` source files, 0 issues), `uv run alembic check` (`No new upgrade operations detected.`).
- **Frontend Quality, Build & Unit Tests**: `npm run format:check`, `npm run lint` (0 errors, 0 warnings), `npm run typecheck` (`tsc -b`), `npm run build` (`vite build`), and `npm test -- --run` (`13` files, `61 passed`).
- **Playwright E2E**: `15 passed` locally (`npm run test:e2e`, `7.0s`) and `15 passed` against rebuilt Docker Compose (`E2E_BASE_URL=http://127.0.0.1:8080 npm run test:e2e`, `3.1s`).
