# Requirements — ytLecture2slide

## Phase 9.8 — current approved scope

This section supersedes historical phase restrictions below. Audit/fix confirmed defects, run
offline regression, inspect ShellHub read-only, prepare production deployment and verified backup/restore.
Production architecture is linux/amd64 (x86-64); Apple Silicon development does not authorize ARM64
production images or multi-architecture publication. Future GitHub Actions must publish both AMD64
images to GHCR with immutable version/commit references. No homelab changes/deployment, live YouTube,
Chrome automation beyond ShellHub, commit/push/merge, runner installation or final CI/CD implementation.
Preserve acquisition/network behavior, authentication, local data and the standalone POC/fallback branch.
See [operations](docs/HOMELAB.md) and [actual results](docs/PHASE9_8_REPORT.md).


## Phase 9.7 — current cleanup requirements

The approved Phase 9.7 request supersedes earlier instructions to retain Canvas execution.
Only stream acquisition can create new processing jobs. Remove Canvas worker tabs, seek/playback,
frame callbacks, screenshot transfer and execution routes while preserving pairing, authentication,
worker authority, OPFS staging (shared 1 GiB), complete uploads, FFmpeg/PDF processing and diagnostics.
Historical IDs, rows, migrations, screenshots, archives and PDFs must remain accessible; regeneration
uses existing screenshots and recapture creates a separate stream job. Preserve compact layouts.
No acquisition/network redesign, browser automation, live YouTube testing, destructive migration,
commit/push/merge or Phase 9.8 work. Keep the standalone POC out of production builds. Back up and
verify database/media preservation before and after deployment. See [report](docs/PHASE9_7_REPORT.md).


Current approved scope: **Phase 9.5 — dashboard and extension stream UI integration**, following
native validation/extraction/PDF generation in Phase 9.4. This section supersedes conflicting
historical phase restrictions below. No new acquisition strategy, Canvas removal, Phase 9.6,
live Chrome acquisition experiment, LLM/OCR or paid AI integration is authorized.

- FR-33: Videos and Processing Jobs expose the backend stream lifecycle, individual/selected/filtered
  queueing, duplicate and completed-PDF prevention, keyword exclusion and explicit preserving recapture.
- FR-34: Separate acquisition/download workers from native backend processing; show authoritative
  transfer/validation/extraction/PDF metrics and failure reasons. Unknown totals/speed/ETA remain unknown.
- FR-35: Persist independent GUI download/processing capacities and screenshot interval. Processing
  supports 1–4 within the operator's STREAM_PROCESSING_LIMIT ceiling; download capacity respects
  CAPTURE_MAX_WORKERS. Preserve environment defaults, existing schedules and running jobs on reduction.
- FR-36: Keep secure dashboard approval, Save URL/Connect/Connected/Clear states. Persist selected
  download workers independently across popup/browser/extension lifecycle. Start/Stop gates future
  claims; Stop drains current transfers. Clear stops acquisition without deleting committed backend data.
- FR-37: Use stage-appropriate Pause/Resume/Cancel/Retry, preserving Recapture, screenshot/PDF access
  and screenshot-only PDF regeneration. Confirm destructive actions and disable conflicting requests.
- FR-38: Provide centred, responsive, internally scrollable metadata dialogs with full-width wrapped
  descriptions. Screenshot viewer preserves aspect ratio, lazy authenticated images, first/previous/
  next/last, keyboard/direct frame navigation, fit/native views and scheduled HH:MM:SS timestamps.
- FR-39: Format displayed durations and time-of-day as HH:MM:SS, preserving durations over 24 hours,
  useful dates, numeric API measurements, timezone-aware storage and historical PDFs. Share runtime utilities.
- FR-40: Batch typed REST summaries, avoid N+1/media hashing during polls, prevent overlapping requests,
  clean up on unmount and gracefully stop protected polling on expired administrator sessions.
- FR-41: Preserve historical/Canvas/stream records and unified PDF access. Measure storage and retain
  failed/cancelled sources. Automatic screenshot deletion stays disabled; stream screenshots remain
  protected from legacy manual retention cleanup. Delete successful source videos only after verified PDF.
- FR-42: Validate with isolated authorized synthetic media/fixture workers, full Pytest/Vitest, local
  and Docker Playwright, lint/format/types/build/migrations/Compose. Back up and verify production data
  before deployment; preserve volume, credentials and pairing. No commit, push or merge. Stop at 9.5.


Approved POC alignment (2026-11-30): dispatch video requests immediately without awaiting
background tracking; maintain existing asynchronous backend progress/failure reporting. Use
the latest valid session capture until metadata is ready and preserve bounded SABR names/codes
without credentials or raw messages. Keep 480p/360p-only resolution selection, strict media
validation, two SDK segment retries and backend whole-download authority. Serialize capture
with resolver lifecycle changes; ensure cancellation/timeout cleans up while metadata is pending.
No public backend API, schema, dependency, browser setting or standalone POC changes.

Approved POC recovery correction (2026-11-30): restore the POC SDK limit of two retries
per failed segment within the current acquisition, using SDK backoff and bookkeeping. This
supersedes earlier zero-segment-retry rules. Backend whole-download retry classification,
budget/backoff, leases and commands remain authoritative. Preserve stall limits, exact-byte/EOF/
container/metadata validation and incomplete-download rejection. Compose SDK and acquisition
cancellation; clear stale visible acquisition errors on automatic retry while retaining history.
No new public API, schema, dependencies, browser flags or standalone POC modifications.

Approved QUIC follow-up: correlate only proven offscreen media requests, preserve safe diagnostics
for HTTP-200 body-read failures and unknown errors, aggregate trace floods, keep backend retry/
acquisition/security contracts intact, and rebuild the extension. A user-operated, reversible
QUIC-disabled comparison must establish live resolution separately; the agent must not change
personal Chrome settings or claim that synthetic tests prove the network failure is fixed.

Historical approved scope: **Phase 9.1 backend-controlled stream orchestration only**. This supersedes
the earlier reverted stream integration plan. Preserve the legacy Canvas implementation and the
standalone `stream-download-poc/` unchanged. No manual Chrome operation, acquisition engine,
complete-media transfer, FFmpeg/FFprobe, extraction, PDF changes or UI redesign in this phase.

- FR-26: Backend owns explicit queued → preparing → downloading → downloaded → uploading →
  uploaded → validating → extracting → generating_pdf → completed transitions, plus pause,
  retry, cancellation, failure and user-action states. Worker reports cannot certify receipt/PDF.
- FR-27: Individual and atomic bulk start/pause/resume/cancel/retry; durable queue start/pause.
  Pausing the queue blocks new assignments; active jobs keep their leases and command polling.
- FR-28: Reuse pairing/authentication, registration, shared worker records and SQLite job tables;
  one job per worker, global capacity 1–4 with default 1, generations and renewable leases.
  Cancel revokes mutations; old progress and obsolete command acknowledgments are rejected.
- FR-29: Separate byte counts, optional totals/percent/speed for both transfer stages, optional
  elapsed durations/ETA/resolution, failure reasons, heartbeat and command acknowledgment.
  Unknown measurements remain null; timestamps are Unix seconds, durations numeric seconds.
  Later UI will format elapsed times HH:MM:SS. Sample progress to bound SQLite writes.
- FR-30: Backend owns whole-download retry classification, budget and exponential backoff;
  SDK segment recovery is bounded to two retries within each active acquisition. Keep complete media
  for upload retry on its owning installation; restart incomplete downloads without byte resume.
  Release the worker only on trusted durable receipt, cancellation, terminal failure or lease loss.
- FR-31: Use additive migrations and verified pre-upgrade backups; preserve all historical media,
  metadata, Canvas payloads and migration history. Isolate stream records with a discriminator.
- FR-32: Offline simulated workers verify lifecycle, commands, four assignments/capacity, leases,
  restart, retries, security and historical preservation. Run full backend tests, Ruff, mypy,
  Alembic and isolated Docker validation. Live throughput remains unverified.

Earlier Canvas requirements and acceptance evidence follow; they continue to apply to that path.


Current approved scope: Phase 8.2F coding, cleanup, optimization, automated verification and
documentation without native Chrome control. The earlier live-acceptance prerequisite is waived
for this work only. Preserve the modular monolith, local Canvas/JPEG processing, pairing and
historical media. Phase 8.2D acceptance and production readiness remain pending user-assisted
Chrome tests; simulated HTTP workers do not establish actual playback performance.

| ID | Current requirement |
| --- | --- |
| FR-01 | Reusable channel CRUD/activation, UTF-8 CSV import/export, configurable examination keywords and canonical YouTube identity validation. |
| FR-02 | Manual YouTube Data API discovery with configurable rolling lookback, strictly greater than minimum duration, ownership checks, quota tracking and live/upcoming deferral. |
| FR-03 | Persist video metadata and Unicode exclusion rules; reevaluate title eligibility without deleting history. |
| FR-04 | Capture authorized lectures in regular Chrome using HTMLVideoElement + Canvas only; no full media download or server browser acquisition. |
| FR-05 | Pause and randomly seek; verify frame readiness, timestamp and full-frame dimensions; accept native 360p/480p/720p and encode JPEG quality 85 without upscaling. New jobs default to 60-second intervals; persisted GUI settings can change future schedules. |
| FR-06 | Preserve installation authentication, pairing, ownership, backend-controlled missing-frame recovery, idempotent uploads and recoverable state. Management operations require a server-side administrator session or administrator Bearer credential. Cookie mutations require CSRF protection. |
| FR-07 | Generate and validate image PDFs asynchronously (concurrency 1) using PyMuPDF without blocking worker uploads/heartbeats; preserve chronology, source identification and JPEG bytes; publish atomically only after validation. |
| FR-08 | Preserve existing PDF Library metadata, preview, downloads, selected ZIPs and historical slide-generation references. Unify historical/capture listing, paginated search/filter/sort, native preview, individual/mixed ZIP downloads and screenshot-only PDF regeneration; preserve both records for the same video. |
| FR-09 | Preserve dashboard/sidebar, Channels, Videos, Processing Jobs, PDF Library, Settings, compact tables and shared accessible UI. Videos and Jobs manage capture state, bulk queue/control operations and missing-frame recovery; show independent worker health and paginated native screenshot previews. |
| FR-10 | Preserve user configuration, credentials, source videos, frames, slides, captures, PDFs and recoverable intermediates. Physical historical-media deletion needs separate approval. |
| FR-11 | Keep migration history, use verified backups before pending migrations of existing databases, retain historical schema where safe removal cannot be proved. |
| FR-12 | Remove obsolete acquisition, smartboard processing, deduplication, reconstruction, scheduling, executors, runtime dependencies and associated UI/configuration/tests. |

Defaults: manual discovery, seven-day lookback, configurable `IDO` keyword, duration strictly
over 1200 seconds, capture capacity 1, 60-second full-mode sampling, JPEG 85. There is no
scheduled execution, adaptive sampling, obstruction removal, automatic media cleanup or OCR/AI.

Non-functional requirements: modular monolith; explicit dependencies; framework-independent
domain logic; typed and validated boundaries; bounded local resource use; structured logs;
actionable sanitized errors; atomic outputs; least privilege; no secrets in browser bundles;
Docker Compose on Ubuntu; offline routine tests with mocked external services; strict types,
linting and relevant regression tests. Respect content permissions and access restrictions.

Acceptance includes retained capture/upload/PDF behavior, historical data and PDF accessibility,
clean builds/startup/Docker deployment, regression checks and honest recorded limitations.
Mocked tests alone do not certify a live authorized-lecture run.

FR-13: All dashboard statistics and processing state originate from backend state. Routine
progress queries must not hash JPEG files; verify integrity at recovery/completion boundaries.
FR-14: Preserve active schedules when saving capture settings; validate limits server-side.
FR-15: Handle expired administrator sessions without persisting secrets or automatically
resuming authentication-required work. Preserve extension credentials independently.

Phase 8.2F adds discovery optimization and verified manual screenshot retention. Automatic
deletion remains disabled; no scheduler is introduced.
Do not begin a later phase without explicit user approval.

FR-16: Every seek must provide decoded media-time evidence, including background/minimized
tabs and an unchanged currentTime. A seeked event or Canvas success alone is insufficient.
Preserve legitimate equal images at different timestamps. Suspended rendering must time out
safely and report failure; full background reliability still requires live verification.
FR-17: Backend persists bounded startup failure counts and exponential-backoff deadlines;
delayed jobs must not block another eligible job. Explicit resume resets startup budget.
Do not duplicate preparation retry scheduling in the extension.
FR-18: Explicit dashboard recapture creates separate jobs and preserves original JPEGs/PDFs;
job-row recapture preserves the saved schedule and supports lectures without discovered rows.

Acceptance evidence and unresolved live checks: docs/PHASE8_2D_STABILIZATION_REPORT.md.

FR-19: Extension-created capture tabs use one native blue `Lecture Capture` group; serialize
creation, reuse proven ownership after service-worker/browser recovery, preserve collapse/focus,
and never adopt or close unrelated tabs. Group names and remembered numeric IDs alone are not
ownership proof. Missing tab-session proof must preserve tabs for review. Use only `tabGroups`
as the added permission; remove unused `activeTab`.
FR-20: After existing mute/quality/resolution preparation, pause and validate a decoded frame
at zero for new jobs or directly at the first missing backend timestamp for resumed jobs.
Only backend-scheduled timestamps are uploaded; committed valid frames are not recaptured.
FR-21: Close owned worker tabs only after successful backend screenshot completeness
acknowledgment, independently of PDF completion; distinguish intentional closure from failure,
restore retained-tab settings, preserve paused/intervention tabs and claim subsequent work.

Current live evidence: corrected jjs 45-page recapture and all 19 suspect timestamp comparisons
pass. Full unattended background/failure/benchmark acceptance remains open; default capacity 1.
Bounded 1/2/4 observations captured 17/15/7 of 251 frames without a completed lecture/PDF;
these do not satisfy full benchmark acceptance. Recovery must block replacement-tab creation
when matching retained tabs have uncertain ownership proof. Preserve collapse when adding tabs.
The user requested checkpoint/stop: workers stopped, no queued/active jobs, media preserved.


FR-23 (Phase 8.2F): Preserve keyword search semantics; support explicit all-upload (`*`) playlist
discovery with cached upload playlist IDs, rolling-window pagination, batched new-ID metadata,
live/upcoming fallback searches, completed-stream handling and independent quota buckets.
Retain manual triggering. Known persisted videos must not trigger redundant metadata requests.

FR-24: Completed capture screenshot cleanup requires a committed PDF, all scheduled frame
records, exact page count and JPEG bytes/dimensions/hashes, and durable publication before any
source deletion. Persist retention (default 30 days), usage/eligibility, dry run and explicit
administrator cleanup controls. Protect all non-completed jobs, historical/unknown files and
active processing. Preserve interrupted cleanup recovery, exact preview, regeneration and safe
PDF deletion after cleanup. Automatic deletion stays disabled pending explicit approval.

FR-25: Verify resource/security behavior using isolated tests and measured benchmarks. Keep
capacity 1, JPEG85, muted 480p/360p, decoded timestamps, backend retries, one outstanding JPEG
per worker and PDF concurrency 1. Preserve user deployment/credentials/volumes and provide a
manual acceptance checklist and operations guide. No production-ready or live-capacity claim.
