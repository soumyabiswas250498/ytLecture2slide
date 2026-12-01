# Phase 9.4 — Backend video processing and PDF generation

Date: 2026-11-30. Scope: Phase 9.4 only. No commit, push, merge, native Chrome operation,
YouTube acquisition test, LLM/OCR integration or new image-processing feature.

## Implementation and architecture

- Durable uploads automatically enter `uploaded → validating → extracting → generating_pdf → completed`.
  Backend capacity uses `STREAM_PROCESSING_LIMIT` (default 1, range 1–4), independently of extension
  download slots. Queue pause still controls acquisition; individual controls govern received jobs.
- Native FFprobe checks MP4/WebM format, video stream, duration and resolution. Receipt size/SHA-256,
  available discovered source duration (tolerance max 2 seconds/1%), reported downloaded dimensions,
  full FFmpeg decoding and decoded endpoint are checked before extraction. Invalid files remain.
- Reuses dashboard interval configuration and `generate_schedule` (default 60 seconds). Native
  FFmpeg seeks/extracts frames without scaling or video transcoding. A temporary lossless PNG is
  encoded once with existing PyMuPDF at exact JPEG quality 85. Scheduled and actual PTS timestamps
  are retained in existing `CaptureFrameRecord` records, with native dimensions and SHA-256.
  Verified existing JPEGs are reused; missing/damaged frames are recovered from the retained video.
- Reuses `PyMuPdfGenerator`, lossless image embedding, capture directory/filename conventions,
  metadata and exact JPEG archive verification. Page count, ordering, dimensions and every embedded
  JPEG's bytes must match committed screenshots before publication/completion. Stream PDFs join
  the existing library; authenticated screenshot, PDF preview/download/ZIP, deletion and regeneration
  routes support stream artifacts. Existing Canvas queues, exclusions and historical PDFs remain.
- Persistent file locks serialize each job and capacity slot across executors; children inherit job
  locks. SQLite transactions guard control/state/publication races. Pause/cancel/shutdown terminate
  native children (terminate, bounded wait, kill fallback), preserving committed screenshots. Startup
  resumes interrupted stages; explicit Retry uses existing bounded retry budget/backoff and the
  stored video. PDF regeneration needs screenshots only after source cleanup.
- Independent `processing` metrics persist validation, schedule/completed counts, extraction/PDF
  percentages, frame throughput, resolution/duration, stage/overall HH:MM:SS elapsed and extraction
  ETA. Existing download/upload metrics remain separate; failures persist in `failure_reason`.
  Native-stage elapsed updates are sampled using existing progress persistence configuration.
- Exact archive verification and durable PDF publication precede completion commit. Only then is
  the temporary video unlinked and its directory fsynced, followed by a durable cleanup marker.
  Restart retries interrupted cleanup. Receipts remain auditable after deletion. Failed/cancelled
  source videos, historical screenshots and historical PDFs are retained.
- Modular monolith retained. Native media adapter separates subprocess details from application
  orchestration. JSON payload additions are backward compatible; no SQL schema migration required.

## Files created and modified

Created:

- `backend/app/infrastructure/native_video.py`
- `backend/app/services/stream_processing.py`
- `backend/tests/test_stream_processing.py`
- `docs/PHASE9_4_REPORT.md`

Modified:

- `backend/app/core/config.py`, `backend/app/domain/{capture,stream}.py`, `backend/app/main.py`
- `backend/app/repositories/{pdfs,stream}.py`, `backend/app/services/{capture,stream_upload}.py`
- `backend/tests/{test_stream_upload,test_stream_control_cli}.py`, `scripts/stream_control.py`
- `backend/Dockerfile`, `docker-compose.yml`, `.env.example`
- `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`

Dependency: Debian native `ffmpeg` package (includes `ffprobe`) for local decoding/extraction.
No Python, frontend or extension dependency added. Decode/encode threads are bounded to one;
per-stage timeout defaults to 21600 seconds. Python modules can use `NativeVideo` independently.

## Verification

- Backend full Pytest: **278 passed**, five existing PyMuPDF/SWIG warnings.
- Native processing integration: **16 passed** (included in full suite); CLI duration regression passed.
- Native processing coverage: synthetic 121-second MP4/WebM; exact 0/60/120-second schedules, actual
  timestamps/native dimensions, library/screenshots/PDF regeneration, truncated/corrupt files,
  altered SHA integrity, pause/resume/cancel, failed extraction/PDF retries and source retention,
  interrupted execution/missing-frame recovery, job exclusivity, independent processing capacity,
  real native child termination and post-completion cleanup recovery.
- Transfer-only tests isolate the scheduler because their deliberately non-video bytes test receipt
  storage/reconciliation. Automatic execution is tested separately using valid synthetic media.
- Frontend Vitest: **55 passed**; extension Vitest: **214 passed**.
- Playwright: **14 passed**, isolated local backend and bundled test browser; no native Chrome used.
- Backend Ruff lint/format and strict mypy passed; CLI Ruff/mypy/help passed. Frontend and extension
  ESLint, Prettier, TypeScript checks and production builds passed. `git diff --check` passed.
- Docker Compose configuration and final image build passed. Disposable no-network/no-production-
  volume container: native MP4 and WebM → three ordered screenshots → verified library PDFs → video
  cleanup, plus app restart and historical receipt retrieval, passed against final image.
- Known tool warnings: existing PyMuPDF/SWIG deprecations, jsdom navigation limitation, dependency
  Rollup annotation warnings and existing frontend bundle-size warning; checks still passed.

## Deployment and data preservation

Healthy deployment: `http://127.0.0.1:8080`. Existing frontend image and application-data volume
preserved. Verified pre-deployment SQLite backup:
`/data/database/backups/app.d599245f980e4540af5b8bcb7b15a734.db` (inside existing volume).
No schema change; `alembic check`: no new upgrade operations. SQLite integrity: `ok`.
All **10** historical Canvas payloads and the existing pairing identity/token hash match backup.

One previously uploaded video automatically completed through the deployed executor: **81** ordered,
verified native **854×480** screenshots and an **81-page PDF**. Screenshot hashes, PDF page count,
committed cleanup marker, absent temporary video and retained receipt were independently checked.
No video acquisition or browser interaction was performed. Two earlier acquisition failures remain.

## Manual testing

1. Open `http://127.0.0.1:8080`, retain current pairing, and use an authorized downloadable video.
   Follow existing extension acquisition instructions; the backend now continues automatically
   after upload. Check PDF Library for the completed PDF and screenshot previews.
2. Run `python3 scripts/stream_control.py jobs` and copy the stream job UUID. Administrator token
   is prompted securely unless already supplied through `CAPTURE_ADMIN_TOKEN`.
3. Run `python3 scripts/stream_control.py status JOB_UUID`. Expect validation, extraction counts,
   PDF percentage and HH:MM:SS durations; transfer metrics remain separate.
4. During processing, use `python3 scripts/stream_control.py control JOB_UUID pause`, inspect paused
   state, then `control JOB_UUID resume`. Committed screenshots are reused. Cancel a separate test
   job with `control JOB_UUID cancel`; its retained source is preserved.
5. On a failed job, inspect its error, resolve the cause and use `control JOB_UUID retry`. Backoff
   and existing retry budget apply; download is not repeated. For a successful job use
   `python3 scripts/stream_control.py regenerate JOB_UUID` to regenerate from screenshots.
6. Restart the backend during a separate processing test with `docker compose restart backend`.
   Verify recovery, chronological screenshots and matching PDF page count. Check the receipt with
   `python3 scripts/stream_control.py receipt JOB_UUID`; after completion it remains an audit record.
7. To change backend capacity, set `STREAM_PROCESSING_LIMIT` in `.env` and recreate the backend
   with `docker compose up -d backend`. Extension capacity remains separately configured.

## Acceptance, limitations and pending work

Phase 9.4 implementation/deployment acceptance satisfied by automated and deployed artifact checks.
User-assisted Chrome download/control testing remains manual. No subsequent phase started.

Full decoding adds a validation pass before extraction. ETA/throughput are available for extraction;
validation/PDF ETA remain unknown. Elapsed times represent wall time, including interruption.
The existing dashboard is not redesigned; detailed processing status is available through REST/CLI.
Unusual containers, unsupported codecs/timebases or out-of-limit dimensions are rejected
conservatively with source retention. When independent source duration is unavailable, a well-formed
shortened file cannot be distinguished from an intentionally shorter source solely by decoding.
Retries require operator action after failures and remain bounded by existing controller policy.
Cancelled/failed source retention is intentional; automatic cleanup applies only to verified success.
Linux/macOS `flock` semantics are required, matching Docker/Ubuntu deployment.

Pending work: user feedback and manual authorized-video testing. Stop after Phase 9.4.
