# Requirements — ytLecture2slide

Current approved scope: Phase 8.2A cleanup following user acceptance of the Chrome Canvas
proof of concept. This supersedes retired download/image-processing/scheduling requirements.
AGENTS.md governs engineering. Historical evidence remains in the phase reports.

| ID | Current requirement |
| --- | --- |
| FR-01 | Reusable channel CRUD/activation, UTF-8 CSV import/export, configurable examination keywords and canonical YouTube identity validation. |
| FR-02 | Manual YouTube Data API discovery with configurable rolling lookback, strictly greater than minimum duration, ownership checks, quota tracking and live/upcoming deferral. |
| FR-03 | Persist video metadata and Unicode exclusion rules; reevaluate title eligibility without deleting history. |
| FR-04 | Capture authorized lectures in regular Chrome using HTMLVideoElement + Canvas only; no full media download or server browser acquisition. |
| FR-05 | Pause and randomly seek; verify frame readiness, timestamp and full-frame dimensions; accept native 360p/480p/720p and encode JPEG quality 85 without upscaling. Full mode uses 60-second intervals. |
| FR-06 | Preserve installation authentication, pairing, ownership, durable pending screenshots, timestamp completeness, idempotent uploads and recoverable state. Pause/resume/cancel remain extension-controlled with explicit intervention when needed. |
| FR-07 | Generate and validate image PDFs locally using PyMuPDF, preserve chronology, source identification and JPEG bytes; publish atomically only after validation. |
| FR-08 | Preserve existing PDF Library metadata, preview, downloads, selected ZIPs and historical slide-generation references. Capture PDFs remain in the authenticated existing capture API. |
| FR-09 | Preserve dashboard/sidebar, Channels, Videos, Processing Jobs, PDF Library, Settings, compact tables and shared accessible UI. Jobs shows read-only historical runs; current capture control stays in the extension. |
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

Deferred: four capture workers, leases, backend assignment, backend-controlled missing-frame
recovery, IndexedDB removal, discovery optimization and final dashboard redesign. Do not begin
a later phase without explicit user approval.
