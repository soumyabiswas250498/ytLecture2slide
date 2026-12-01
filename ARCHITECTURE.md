# Architecture — ytLecture2slide

## Phase 9.7 execution boundary

Only stream jobs may be created: download → OPFS staging → complete-file upload → native
FFprobe/FFmpeg extraction → verified PDF. Acquisition, hidden iframe/offscreen, QUIC diagnostics,
1 GiB shared OPFS budget, worker leases and stream recovery are unchanged.

`CaptureService` retains installation authentication/pairing, worker registration/idle heartbeat,
settings, historical reads, screenshot recovery and PDF generation/cancellation. Canvas queue
creation, claim, seeking/screenshot upload, instruction batching and failure retries are removed.
`CaptureTransaction.save` updates existing historical records only; new Canvas records are rejected.
`processing_mode`, identifiers, frame payloads, retry rows, tables and migrations remain intact.
Canvas strategy values persist only for historical payload decoding. Unfinished historical records
retain their recorded state and never acquire workers; operators may cancel and recapture as stream.

The extension no longer builds a content capture script or ships worker-tab/group code. Removed
permissions: `scripting`, `tabs`, `tabGroups`; `chrome.tabs.create` for pairing does not require the
`tabs` permission, which grants access to sensitive tab properties. Existing host grants, framing
rule, muted iframe script, offscreen/network APIs and optional backend-origin grants remain.
No dependencies or architectural layers were introduced. Earlier phase sections below are historical;
Canvas execution descriptions are superseded by this section.

## QUIC diagnostics follow-up

The existing offscreen fetch adapter registers media request descriptors through a validated,
trusted runtime bridge without awaiting acknowledgment; native fetch starts immediately.
Background TransportRegistry binds Chrome request IDs only to an exact URL/method and verified
offscreen document. Personal
Chrome tabs, other documents and ambiguous requests remain unassociated. Descriptors are in-memory,
limited to 64 entries with 120-second expiry. Up to 64 early offscreen request identities
are buffered with a 5-second expiry for events preceding registration; they contain only
URL/method/document/frame/request identifiers and safe terminal status, never request bodies.
Late matching requires the same exact URL/method and verified document, with ambiguous matches
left unknown. Up to 64 finished-assignment identifiers expire after 120 seconds to reject late
registration after cleanup. Terminal matched network events discard their URL, and
acquisition cleanup/Clear Connection removes entries. Service-worker loss may remove diagnostics
without changing acquisition or backend authority. Diagnostic RPC waits are capped at 500 ms
and are not awaited on the video request path. Failure lookup accepts only the current request
identifier, so a recovered earlier transport failure cannot describe a later SABR failure.

Acquisition catches response-body errors separately from the earlier HTTP-header response. It
records a fixed SDK/application category, reading/validation boundary, received bytes, latest
request status, available opaque Chrome error description and bounded SABR error type/code.
Only the strict SDK error shape is parsed; arbitrary messages and sensitive text remain omitted.
It waits at most 250 ms for a late Chrome terminal event before using unknown evidence.
Signed URLs, arbitrary exception messages,
credentials and media bytes never enter exported results. Browser error descriptions do not control
retry policy. HTTP APIs, failure reason strings, job records and retry budgets remain unchanged.

Chunk/reservation activity is aggregated before runtime transport/storage: at most one periodic
sample per second per attempt plus final counters. Existing trace-store limits remain. Manual
`--disable-quic` testing is an external browser comparison, not an extension transport override.
See [verification and limitations](docs/QUIC_DOWNLOAD_REPORT.md).

## Current integration — Phase 9.7

The modular monolith and approved stack remain. The primary dashboard uses the existing stream
controller and native media pipeline; historical artifact access is isolated behind Legacy history.
StreamDashboard applies queue policy within serialized SQLite transactions, while
StreamDashboardRepository owns paginated SQL/latest-video lookup and batched active worker/
processing projections. Domain DTOs validate additions; routes reuse Admin authentication and CSRF.
No separate job-state machine, WebSocket, schema migration or dependency is introduced.

Successful dashboard queueing explicitly starts the acquisition queue. Exclusions, unfinished
stream/Canvas work and existing PDFs are checked before creating jobs. Confirmed recapture creates
a separate record with the saved schedule. Older stream payloads resolve discovered metadata by
YouTube identity; saving them preserves existing indexed video/library links.

Existing app_settings capture configuration gains processing_jobs. STREAM_PROCESSING_LIMIT is
both default and hard operator ceiling (1–4); a saved processing preference is clamped to it on
startup. Older settings retain the environment default. Acquisition preferences respect
CAPTURE_MAX_WORKERS. Scheduler threads are provisioned up to the operator ceiling and check the
current GUI limit before new jobs; active jobs finish on reduction. Independent persistent inode
locks continue to enforce processing exclusivity. New stream requests freeze their interval.

The popup keeps the existing secure pairing states. selectedWorkers and acquisitionEnabled persist
in trusted local Chrome storage. Offscreen obtains them through its existing runtime bridge and
claims at min(selectedWorkers, backend capacity), or zero when stopped. Occupied assignments keep
polling and finish safely. Clear Connection uses the existing controller shutdown and drops only
local ephemeral acquisition state. The stream path uses hidden iframes, with existing finally-block
cleanup; it owns no regular Chrome tabs. Pairing still opens its dashboard approval page; acquisition creates no worker tabs.

TanStack Query shares stream jobs/overview, polls active pages every two seconds and idle pages
every fifteen seconds, cancels on unmount and deduplicates in-flight requests. PDF Library polls
at thirty seconds. A protected 401 invalidates the shared administrator session and disables job
polling. Queries use persisted metadata, never media hashes. Storage inspection is explicitly
on-demand and protects stream originals from legacy screenshot deletion.

Shared dashboard duration formatting uses HH:MM:SS; wall-clock dates use a distinct timezone-aware
formatter. Extension transfer displays reuse formatTime. Python PDF labels, processing and the
standalone CLI share domain/time_format. Historical numeric APIs/database values/PDFs are unchanged.
Shared artifact actions serve Videos/Jobs/PDF Library; screenshot metadata is paged and one image
loads at a time. Metadata dialogs reuse the existing centred Modal at an 85vh maximum.

See [implementation, contracts, verification and limits](docs/PHASE9_5_REPORT.md).
The sections below preserve earlier architectural decisions and their phase-specific constraints;
references to absent FFmpeg/stream executors describe historical Canvas-only operation.


## Phase 9.1 stream orchestration

The backend controls the stream lifecycle; the extension is an execution worker. Domain contracts
and the explicit transition graph live in `app/domain/stream.py`; `StreamService` applies commands,
leases, retry budgets/backoff and progress rules; `StreamRepository` reuses capture transactions,
workers and jobs. Thin REST routes reuse pairing, installation Bearer authentication, administrator
sessions and CSRF/origin validation. No dependency or external orchestration service is added.

An additive `capture_jobs.processing_mode` discriminator defaults existing rows to `canvas`.
Stream JSON is validated independently; Canvas repository, dashboard, storage and PDF queries
remain isolated. No historical payload, table or migration is rewritten. Existing Alembic backup
logic verifies a SQLite snapshot before upgrading an existing database. WAL, FULL synchronization,
busy timeout and `BEGIN IMMEDIATE` preserve serialization and assignment safety.

The durable `app_settings.stream_queue_running` flag starts false. Shared worker assignment counts
bound both modes to `CAPTURE_CONCURRENT_LIMIT` (default 1, maximum 4). A stream worker remains
assigned across download/upload and in-place retries. Pause requests require worker acknowledgment;
cancellation immediately revokes mutation authority while retaining exact-command delivery.
Expired commands are explicitly invalidated; obsolete generations cannot mutate progress or work.
Restart preserves live leases and reconciles expired/orphaned assignments on startup and polling.

Complete extension media is identified by an opaque installation-scoped token. Upload retry/resume
keeps that token; another installation cannot claim the retained artifact. Missing-media reports
let the backend authorize a fresh download under its retry budget. Incomplete downloads restart
from zero. No byte-resume capability is claimed. Progress snapshots are sampled at configurable
intervals, with immediate stage/result/command persistence and bounded heartbeat/last-seen writes.

Only a trusted internal transfer integration may acknowledge verified durable media receipt and
release the slot into `uploaded`; worker `upload_complete` reports are rejected. The transfer
implementation must validate, atomically publish/fsync, and durably record an idempotent receipt
before invoking this boundary. No media endpoint or executor exists in Phase 9.1. Validation,
extraction and PDF states/transitions are contracts for later phases, never simulated completion.
See [API contracts, checks and limits](docs/PHASE9_1_REPORT.md).

## Historical Canvas architecture (execution retired in Phase 9.7)


Current architecture after Phase 8.2F automated hardening and screenshot retention. Earlier design/implementation evidence is preserved
in `docs/PHASE1_REPORT.md` through `docs/PHASE8_2B_REPORT.md` and the Chrome POC report.

The application remains a modular monolith: React dashboard, FastAPI backend and SQLite.
A separate regular-Chrome Manifest V3 extension captures lectures. No scheduler, download
executor, extraction executor or slide-processing executor is registered at application startup.

```mermaid
flowchart LR
    Dashboard --> API[FastAPI routes]
    API --> Channels[Channel and discovery services]
    Channels --> YouTube[YouTube Data API]
    API --> Library[Historical PDF Library]
    Extension[Chrome 1-4 worker tabs] --> Capture[Authenticated capture API]
    Capture --> Service[CaptureService]
    Service --> JPEG[Atomic JPEG storage]
    Service --> PDF[Async PyMuPDF executor concurrency=1]
    PDF --> Published[Capture PDFs]
    API --> History[Read-only processing history]
    Channels --> DB[(SQLite)]
    Library --> DB
    History --> DB
    Service --> DB
```

## Boundaries

- Presentation: `backend/app/api/` validates HTTP inputs and maps responses. Frontend features
  own pages; Zod-validated API clients are centralized under `frontend/src/services/`.
- Domain: channel/video/exclusion/capture/PDF contracts and read-only historical run models.
  Historical download status values remain with video metadata, without executable acquisition.
  The independent PDF cancellation protocol now belongs to the PDF domain.
- Application: channel management, manual discovery, keyword rules, capture orchestration and
  historical PDF access. `main.create_app` composes services and session factories explicitly.
- Infrastructure: SQLAlchemy models/SQLite, YouTube metadata client, JPEG validation/atomic
  publication, PyMuPDF generator/validator, safe storage initialization and database backup.
- Repositories isolate persistence. Historical processing repository supports only reads;
  legacy download mutation/recovery helpers and slide/extraction repositories are removed.

## Capture and storage

Content scripts inspect the authorized watch page and its HTMLVideoElement, perform paused
seeks and decoded `requestVideoFrameCallback` media-time validation in every tab, then
draw native frames into Canvas and encode JPEG once at 0.85. Up to 4 independent worker tabs
claim queued jobs, upload each JPEG directly, wait for backend acknowledgment, and release
the image from memory without IndexedDB or offscreen documents. Stale frames and access
failures are reported to the backend for centralized retry or user intervention.

Capture jobs have backend ownership, unique timestamp records, and renewable worker leases.
SQLite `BEGIN IMMEDIATE` transactions serialize short metadata writes while non-blocking
PyMuPDF generation runs on a dedicated single-worker `ThreadPoolExecutor` without holding DB
write transactions. Interrupted `generating_pdf` jobs recover automatically on startup if all
frames are valid. Captures live under `STORAGE_DIR/chrome-capture-poc`. Management endpoints accept either `CAPTURE_ADMIN_TOKEN` Bearer authentication or a server-side
`HttpOnly` admin session cookie (`GET/POST/DELETE /api/v1/capture/admin/session`), with
origin/CSRF validation and HTTPS enforcement for remote production origins. Extension pairing uses
rate-limited, 5-minute single-use pairing requests (`/api/v1/capture/pairing/requests`) verified
by a private client secret and approved in the dashboard Settings UI, with full connection
revocation support.

Historical PDFs use `PDF_DIR`. Their library/preview/download/ZIP paths remain bounded to this
root and preserve saved metadata even after channel deletion. Capture PDFs remain owned by the
capture API and appear in the unified dashboard library. Startup creates
PDF/log/database directories only and never runs historical-media cleanup. The conservative,
descriptor-based storage cleanup utility remains independently testable and unregistered.

## Database compatibility

Alembic head is `a2f3b4c5d6e7` (additive capture status/creation and video/creation indexes),
following `f1a2b3c4d5e6` (`extension_pairing_requests`, extending `capture_installations`
with status/lifecycle columns and adding `capture_pairing_requests`, following `e1a2b3c4d5e6`
which removed retired `apscheduler_jobs` and orphaned `_alembic_tmp_videos` tables, and
`d9e2f3a4b5c6` `capture_orchestration`). All
historical tables, columns, indexes and foreign keys remain intact for history and migration
compatibility; existing `capture_jobs` and `capture_installations` rows are preserved and
backfilled during upgrade.

Online migration checks compare current and expected revisions. Before changing an existing
database, SQLite's online backup API includes committed WAL data, validates integrity and
atomically publishes a mode-0600 backup in `<database-parent>/backups`. Backup failure aborts
migration. No automatic deletion of backups or original data is performed. Stop writers before
production migration; migrations remain an operator/container startup action, not `create_all`.

## Deployment and retained dependencies

Docker Compose runs a private non-root backend and non-root Nginx frontend with readiness
checks and a persistent `/data` volume. HTTPS/access control remain deployment responsibilities.
Removed FFmpeg/Deno/OpenCV/yt-dlp/EJS/APScheduler system/runtime dependencies are absent from
the backend image. Playwright remains a frontend development dependency for E2E tests only.

Direct backend dependencies: FastAPI/Uvicorn (HTTP), Pydantic/pydantic-settings (validated
contracts/configuration), SQLAlchemy/Alembic (persistence/migrations), tzdata (IANA zones),
python-multipart (CSV uploads), httpx/isodate (YouTube HTTP/durations), PyMuPDF (JPEG/PDF work).
Dev dependencies: Pytest, Ruff, mypy and httpx2 (Starlette TestClient/capture response types).
Frontend runtime dependencies remain used by retained React/UI/query/router/schema/style code.
Extension runtime Zod validates messages/API/storage; its dev tools support packaging and
strict checks (`fake-indexeddb` and offscreen processing removed). No new dependency is added.

## Dashboard capture integration (Phase 8.2E)

- The existing TanStack Query/REST client polls live job pages every 2 seconds and inactive
  pages every 15 seconds; PDF Library refreshes every 10 seconds. Background polling follows
  Query visibility defaults. Session state is shared across pages; no WebSocket or second
  frontend job state machine is introduced.
- `api/capture_dashboard.py` is a thin authenticated adapter. `repositories/capture_dashboard.py`
  performs bounded SQL search/status/page queries and batched latest-job lookup for video IDs.
  Timings and estimates originate in the backend. Worker summaries join assigned metadata in
  one batch and independently mark stale heartbeats offline.
- Existing capture list/get methods serve committed state without inspecting every JPEG.
  Lease recovery, retry, completion and PDF generation retain full integrity checks. A failed
  completion commits its integrity diagnosis before returning a conflict.
- PDF Library uses a SQL UNION ALL view of existing `pdf_generations` and capture job payloads.
  No parallel permanent library or historical-record rewrite is introduced. A nullable
  `capture_job_id` distinguishes rows for the same video. Existing PDF services still handle
  bounded on-disk ZIP generation; capture entries use their existing file resolver.
- Capture PDFs generate into unique pending files, then atomically replace the published file
  only while the job remains generating. Cancellation signals stop generation and preserve
  an earlier published PDF. Completion callbacks release finished executor references.
- `app_settings.capture_dashboard_settings` persists validated capacity/interval overrides;
  no new schema revision is necessary. Existing jobs retain their saved schedules. The
  historical orchestration migration gained a type guard for malformed non-text payloads;
  no historical schema or valid-row behavior changes.
- Shared session-cookie authentication protects capture and, when capture is enabled, PDF
  library operations. Cookie mutations require a custom CSRF header, alongside origin and
  fetch-metadata checks. Extension Bearer authentication remains separate. Sessions are
  in-memory and expire across server restarts; installation credentials remain durable.

## Decisions and deferred work

Preserve historical API records, tables, files and source references while removing the
superseded frontend history client and unused progress component. Retain production capacity
1 until actual authorized four-tab Chrome verification supports raising it. No new dependency,
acquisition technology, scheduler, destructive migration or automatic media cleanup is added.
Phase 8.2F was explicitly authorized with manual Chrome checks deferred. See `docs/PHASE8_2E_REPORT.md` for acceptance limits.

## Phase 8.2D stabilization boundaries

`extension/src/decoded-frame.ts` requires a callback for every requested seek, even when the
clock is unchanged. Background `seeked` and elapsed-time shortcuts are removed. Callback
media time must match the backend timestamp; absent evidence times out and reports failure.
This protects accuracy without claiming reliable hidden/minimized throughput before live tests.

The existing capture-job JSON payload persists `startup_failure_count` and
`startup_next_retry_at`, with backward-compatible defaults and no schema migration. Backend
claims skip backoff-delayed jobs; `CAPTURE_MAX_RETRIES` bounds reported startup failures.
Timestamp and startup delays share `capture_recovery.retry_delay`. Explicit resume/failed
recovery resets startup budget. Extension preparation/quality retry loops are removed.
Lease expiry/restart reconciliation remains separate from reported startup failure counting.

Confirmed dashboard recapture uses the existing regeneration contract to create new jobs;
original files remain immutable. Job-row recapture passes the existing timestamp schedule and
source metadata, including orphan/direct jobs. No new acquisition stack, API route, scheduler,
dependency or Chrome permission. Capacity remains 1 pending live acceptance.

## Worker tab lifecycle follow-up (Phase 8.2D)

`extension/src/worker-tabs.ts` isolates native tab ownership/grouping/release from backend job
orchestration. A serialized tab-management queue prevents concurrent group creation; group
identity is recovered from proven owned tabs, never a title search. The existing trusted local
storage records job/video ownership and an opaque marker; the tab sessionStorage holds only
that marker. Recovery revalidates the video and marker through scripting before accepting new
tab/group IDs. Missing proof preserves tabs for review. User group collapse and active focus
are never changed. Mixed user groups are not adopted. Only `tabGroups` permission is added;
unused `activeTab` is removed. No dependency or backend contract changes.

Worker preparation receives zero for a fresh job or the first missing backend timestamp for a
resume, then uses the unchanged decoded media-time seek validation. Resolution recovery receives
the current timestamp. Successful backend completion authorizes owned-tab removal before PDF
completion; slot detachment prevents false onRemoved failures. Retained tabs restore layout and
discardability. Persisted running-pool and intentional-closing state support service-worker
wake/recovery without image storage, a second retry scheduler, or a new keep-alive mechanism.
SessionStorage survival through actual Chrome restart is still a live acceptance requirement.

Preparation's validated snapshot supplies the first matching backend timestamp, avoiding a
redundant paused seek. Stale queued callbacks are discarded within the same deadline; valid
paused decoded evidence remains mandatory. Adding tabs preserves an existing group's collapse;
unnecessary regrouping is skipped. Recovery stages records until proof is verified; matching
lecture tabs with unavailable proof block startup rather than opening replacements.

The suspect lecture has two verified 45-page captures and exact agreement at 19 suspect times.
Background startup/rendering remains unreliable. Chrome restart exposed missing ownership proof;
the final fail-safe guard has regression coverage but still needs controlled live acceptance.
Backend restart/recreation retained committed frames. Full live acceptance and completed 1/2/4
benchmarks remain open. User requested checkpoint/stop; workers stopped, default capacity 1.
See [the checkpoint report](docs/PHASE8_2D_STABILIZATION_REPORT.md).


## Phase 8.2F retention and resource decisions

`CaptureStorageService` implements on-demand inspection and explicit cleanup with the existing
capture transaction boundary. `app_settings.capture_retention` holds a typed 30-day policy;
automatic deletion is rejected. Capture JSON adds a backward-compatible `screenshots_archived`
flag; no historical payload rewrite is needed. Cleanup verifies each embedded original JPEG and
committed frame/page metadata, flushes the PDF/directory, commits the archive marker, then
rechecks completed state under SQLite serialization before unlinking only known JPEGs. Partial
cleanup remains recoverable. Preview restores one timestamp and snapshots bounded JPEG bytes
under the transaction, preventing file-response races with cleanup. Regeneration and explicit
PDF deletion restore all originals before replacing/removing the archive. Unknown/historical
files and all non-completed jobs remain protected. No startup cleanup or scheduler exists.

JPEG verification uses a bounded 4,096-entry cache keyed by path, expected hash, device/inode,
size and nanosecond modification/change times. Changed files are rehashed. Routine dashboard
queries still use committed metadata only. SQLite connections use WAL, FULL synchronization
and a five-second busy timeout. Active assignment counts use indexed SQL rather than loading
all job JSON. Composite indexes avoid the queue-order temporary sort and support per-video
latest-job queries. No historical table/index/migration is removed or rewritten.

Discovery keeps one app-owned HTTP client, closes it at shutdown and reuses daily local quota
counters between manual runs; summaries report per-run deltas. Counters reset on backend restart;
Google remains authoritative. Normal keyword queries retain server search semantics. Explicit
`*` channels use cached upload playlist IDs in app_settings, rolling-window playlist pagination
and batched metadata only for unknown IDs. Live/upcoming event searches are retained in this
mode. Deferred streams are not cached as completed videos and are retried on later manual runs.
API JSON list shapes are validated with Pydantic; malformed responses become sanitized errors.

The extension defaults to one worker. A pending heartbeat suppresses overlapping heartbeats;
401/409 abort the superseded assignment. Existing timers, owned-tab release and screenshot
acknowledgment behavior remain. Pairing polling has a separate 180-request/minute/IP budget
for up to four installations polling every two seconds; failed secrets still lock out after
five failures. Administrative sessions and idle limiter buckets are pruned. No new dependency,
permission, acquisition strategy, keep-alive mechanism or extension retry scheduler is added.

[Operations](docs/OPERATIONS.md), [automated evidence](docs/PHASE8_2F_REPORT.md) and
[remaining manual acceptance](docs/MANUAL_ACCEPTANCE_CHECKLIST.md) define the current boundaries.


## Manual acceptance bug-fix checkpoint (2026-11-30)

Connection state is derived by a focused extension helper: saved URL precedes secure dashboard
approval, and authenticated backend validation precedes worker startup. Local worker preference
is independent of credentials; actual pool size is bounded by backend capacity. Shared ActionLink
and DetailsPopover components centralize dashboard action styling and viewport containment.

Releasing a job clears its mutation lease but retains the last assignment identity. Only that
installation/worker/generation may read inactive instructions, with no assigned batch; writes
still require a live lease. WorkerTabs owns terminal cleanup and retained-tab reconciliation,
with session-marker verification before deletion. No schema or response-shape change is needed.

Decoded seeks allow one bounded muted playback window when paused presentation stalls. A finite,
in-tolerance decoded media timestamp and stable paused video remain mandatory before capture.
No extension retry scheduler or weak currentTime-only fallback was introduced. Fresh background
startup and missing-marker/non-normal-window grouping remain unaccepted; see
`docs/MANUAL_TESTING_BUGFIX_REPORT.md`. Workers are stopped at this checkpoint.

## Current bounded segment recovery

The POC comparison identified a recovery regression: the integration disabled the SDK
segment retries that the POC bounded at two. Acquisition now restores that limit using
googlevideo 4.1.1 bookkeeping and exponential backoff (500 ms, then 1,000 ms). This is
recovery inside an active stream, not an independent job scheduler. Backend whole-download
budgets, leases/generations, commands and backoff remain authoritative. Existing 12-second
first-byte and 25-second media-stall watchdogs cap recovery, including server-directed waits.
The fetch adapter composes SDK/request and acquisition abort signals and refuses to issue a
request after cancellation. EOF/exact-byte/container/native-metadata checks remain mandatory;
98% partial success remains forbidden. Fresh acquisition clears the current worker error
without removing diagnostic history. See [comparison and evidence](docs/POC_RECOVERY_REPORT.md).

## Phase 9.2 acquisition boundary

`extension/src/stream` adapts the existing standalone POC SABR engine. The service worker owns
Chrome APIs/pairing, frame document identities and trusted runtime configuration/status messages;
the offscreen document uses only chrome.runtime and owns backend polling, downloads and retained
Blobs. Backend leases/generations/commands/backoff remain authoritative. No extension job queue
or acquisition retry scheduler exists. Active chunks and retained media share a 512 MiB logical
budget; accepted media is never evicted implicitly. Media is ephemeral across browser/offscreen
restart, reported missing and reacquired only through backend instructions. EOF, exact bytes
when known, container structure and native metadata guard completion. Downloaded workers keep
heartbeats and retained media. Phase 9.3 now supplies the upload boundary below; upload
execution still requires authoritative backend instructions. [Evidence/limitations](docs/PHASE9_2_REPORT.md).

## Current POC acquisition and tracing follow-up

The user-requested tested path supersedes earlier experimental document/nonce gates: one assigned
worker resolves through the original POC hidden iframe and service-worker SABR observer at a time;
resolved streams run concurrently under backend capacity. A persisted single pending resolution,
frame-zero/native-tab exclusion and cancellation cleanup isolate sessions. The original POC framing
rule/mute helper are reused. Capture, navigation, registration and cleanup now share the
observation queue. Valid session captures keep replacing pending data until watch metadata is
ready, matching the POC; invalid, unrelated and post-cleanup messages do not replace it.
Cancellation/timeout races the entire session-and-metadata wait, so an already-captured token
does not delay iframe cleanup. There is no independent job or retry scheduler. Phase 9.2 completeness,
retention and backend authority remain required adaptations.

A shared structured trace has injected sinks: runtime transport in offscreen/popup, serialized
trusted local storage in background. Records are redacted before transport and before storage,
correlated by request/assignment identifiers and bounded to 5,000 events / approximately 2 MiB.
Writes batch at 250 ms. Introspection avoids recursive writes. Display is the latest 200 records;
copy exports full retained history with explicit older-event removal counts. Details and current
acceptance status are in the Phase 9.2 report.


## Phase 9.3 complete-video transfer

`StreamUploadService` receives the raw request iterator through an installation-authenticated
route, writes temporary files incrementally and validates assignment/generation, size and SHA-256.
Per-job filesystem locks prevent duplicate concurrent transfers; a short storage lock serializes
reservations/publication accounting. Declared sizes reserve quota/free space across four streams.
The Nginx stream location disables request buffering. Stream writes, verification and publication run outside the ASGI loop.

Verified files are fsynced and atomically published as UUID-named `.video` files. An atomic,
fsynced JSON manifest records the durable receipt before `acknowledge_media_receipt` commits
`uploaded` and releases the worker in SQLite. The manifest bridges the filesystem/database crash
window without another schema/table. Restart cleans partials and reconciles eligible receipts;
verified files always remain, including files awaiting reconciliation after control/lease changes.
The existing application-data volume owns both temporary and verified storage.

Offscreen workers retain the complete Blob, hash bounded slices and send the original Blob via
XHR for native progress. Polling/heartbeats continue independently. Pause/cancel aborts the HTTP
request; resume/retry restarts it from byte zero using retained media. Polling can recover a lost
HTTP acknowledgment. Both receipt paths release memory; no extension queue/retry policy or
Downloads-directory copy is added. The logical 512 MiB download/retention budget is unchanged.

### Stream backend processing (Phase 9.4)

`StreamProcessingService` schedules durable receipts independently of extension assignments, using
persistent slot/job `flock` locks and serialized SQLite state updates. `NativeVideo` isolates native
FFprobe inspection, complete FFmpeg decoding and cancellable extraction. Children inherit job locks
so a killed parent cannot permit overlapping execution while its child still runs. Existing
`CaptureFrameRecord` and capture directories hold chronological JPEGs; the existing PyMuPDF generator
and exact JPEG archive verifier publish PDFs before completion commits. Capture preview/library
adapters support stream artifacts without placing stream jobs in the legacy Canvas queue. Additive
JSON payload fields retain compatibility; no SQL schema migration or new Python dependency is needed.
Completion commits before source deletion; directory fsync and a cleanup marker make deletion
idempotent/recoverable. Receipt manifests remain after source removal.


### Stream execution history and availability (Phase 9.5 corrections)

`StreamTransaction.save_stream` compares previous/current domain snapshots and writes only meaningful
lifecycle changes to `stream_events` in the same SQLite transaction. Entries retain job/video identity;
queries aggregate stream attempts by YouTube identity with ascending cursor pagination. Existing
payloads are not backfilled. Fixed messages and allowlisted failure codes exclude upstream secrets.
The dashboard/modal formats UTC epoch timestamps in the viewer's timezone.

Authenticated installation heartbeats update `stream_availability` even with local workers stopped.
Queue/retry state and fresh non-revoked installation availability produce transient dashboard waiting
reasons, without new persistent job states. Backend capacity remains authoritative. Popup status
compares requested admission with a fresh observed offscreen snapshot; Stop drains occupied slots.
Acquisition and transport/retry mechanisms remain unchanged. Migration adds only the two tables;
existing Alembic verified-backup protection applies.

### Stream readiness scheduling

The extension classifies fresh player metadata before acquisition and resolves missing format
duration through validated alternatives. Readiness deferrals use dedicated safe reason codes;
backend `StreamService` owns the persisted waiting deadline, backoff and assignment release.
Readiness checks reuse the `retrying` state while keeping their count separate from ordinary
failure retries. Optional fields in the existing job JSON preserve compatibility without a migration.
The dashboard projects human-readable waiting reasons and deadline timestamps. Completed downloads
clear waiting metadata; media completeness verification and durable upload remain unchanged.


## Temporary OPFS staging — current extension

The browser filesystem adapter is injected into the session media store. Native OPFS calls are
confined to `extension/src/stream/opfs.ts`; controller/acquisition depend on the typed storage
boundary. Production has no in-memory fallback. Cold offscreen initialization purges the dedicated
staging directory once; identity changes/Clear Connection release tracked files without clearing
pairing or unrelated storage. Browser service-worker restarts do not reset a live offscreen store.

Acquisition sequentially writes at most 1 MiB views, closes the writer, obtains a File and performs
existing container/metadata checks. The internal Blob-compatible acquisition result is narrowed
to File; the controller continues assigning opaque media IDs with installation/job ownership.
This preserves the independent acquisition/upload boundary without passing files over runtime
messages or changing backend contracts. Upload reads bounded checksum slices and sends the File
through existing XHR. Closed writer references are released; only handles, metadata and File
snapshots are retained. A shared 1 GiB staging cap replaces the historical RAM-retention counter.

Receipts/cancellation/terminal failures delete files after active I/O settles. Same-session retries
retain them. Cleanup failures remain charged, coalesce retries and block new acquisitions; quota,
write/close/read errors remain explicit. No media recovery across offscreen sessions is supported.
No dependencies, manifest permissions, backend schema or acquisition/network strategy changed.
The existing push-based SABR SDK is outside this write-buffer bound; Chrome measurements gate rollout.

## Phase 9.8 production boundary

Production containers target linux/amd64, including native FFmpeg/FFprobe and PyMuPDF.
Pull-only production Compose uses a dedicated bridge, unpublished backend, LAN-bound Nginx with
source-CIDR allowlist, external persistent application-data volume, health checks and bounded logs.
The modular monolith, SQLite transactions, durable receipts and acquisition mechanism are unchanged.
Offline backup/restore infrastructure uses only the standard library and checks database/media/config
as one bundle; restore refuses existing destinations. Deployment and GHCR publication are deferred.
See [deployment decisions and limits](docs/HOMELAB.md).
