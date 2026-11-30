# Phase 9.2 — Download engine integration

Date: 2026-11-30. Status: implementation delivered for user-assisted live testing.
No native Chrome operated. No commit, push or merge. Phase 9.3 is not implemented.

## 1. Implementation

Main extension automatically registers authenticated workers and claims stream assignments using
Phase 9.1 pairing, installation credentials, generations, leases, commands and reports. Backend
capacity alone controls 1–4 slots; reducing capacity prevents further claims outside that limit
while existing leases continue. Queue pause blocks new claims through the existing backend contract.
There is no local job queue or acquisition retry scheduler. SABR segment retries are disabled.

The applicable POC session observation, format selection and video-only SABR engine are reused.
Hidden offscreen iframes supply normal Chrome session attestation. Only one assigned worker resolves through a hidden iframe at a time, matching the tested POC;
resolved downloads run concurrently. One persisted pending resolution prevents session cross-talk,
and native-tab media requests are ignored. The original POC static framing rule is copied unchanged. DRM/restricted playback is
rejected; credentials, signed URLs and PO tokens never reach backend reports or diagnostic logs.
480p is preferred, 360p is fallback, with native MP4/WebM output and no FFmpeg WASM.

Progress is sampled during reads and posted by the controller at approximately two-second polling
intervals; stage changes/results request an immediate controller pass. Bytes, exact total/percentage
when available, speed, elapsed/ETA and selected video dimensions are reported. Resolution is also
checked against native decoded metadata before retention. Displayed durations use HH:MM:SS.
Unknown sizes/ETAs stay null. No stage claims uploaded/completed or performs an upload.

## 2. Files

Created:

- `extension/src/stream/`: acquisition, API/contracts, controller, integrity, session observation,
  offscreen entry, retention, applicable POC types/parser/selection, and focused tests.
- `extension/src/stream-background.ts` and its tests; `extension/src/pairing.ts` shared with Canvas.
- `extension/offscreen.html`, `extension/public/mute-iframe.js`, distributed Apache LICENSE/NOTICE
  and googlevideo MIT notice; `extension/scripts/evaluate-retention.mjs`.
- `scripts/stream_control.py` and this report.

Modified: extension manifest/build configuration, popup HTML/CSS/TypeScript/tests, central API
and tests, legacy worker pairing imports, package manifests/lock; backend stream service/tests;
README, architecture, roadmap and changelog. Standalone POC and Canvas acquisition code remain.

## 3. Architectural decisions

Service worker handles pairing, Chrome APIs, narrow session observation and trusted runtime
messages. Offscreen document owns acquisition, controller polling and retained Blobs. Offscreen
uses **only chrome.runtime**; configuration/status persistence passes through the service worker.
A service-worker suspension therefore preserves active streams/media. Alarm recovery recreates a
lost offscreen document. Browser/offscreen restart loses in-memory media; workers report
`media_missing` for accepted tokens, or `worker_disconnected` for interrupted partial streams.
Backend backoff gates reacquisition. A lease watchdog aborts acquisition even during network stalls.

Pause stops and releases partial acquisition before acknowledging. Resume prepares a fresh attempt.
Cancel stops work, releases applicable media and acknowledges only its exact revoked-generation
command. Obsolete assignments stop. Completed media is installation/job-scoped, retained and
heartbeated while awaiting Phase 9.3. Backend Resume acknowledgment now preserves `downloaded`
instead of prematurely changing it to `uploading`; explicit upload execution remains required.
No HTTP contract shape or database schema changed in this phase.

## 4. Dependencies

Added `googlevideo@4.1.1`, matching the working POC, for its existing SABR/protobuf implementation.
No new backend dependency. Existing Zod, Vite, Vitest and Python standard library cover the rest.
Apache 2.0 attribution and googlevideo MIT license are included in the built distribution/popup.

## 5. Tests and actual results

- Backend full Pytest: **236 passed**, five existing SWIG/PyMuPDF warnings.
- Extension Vitest: **191 passed**, 22 test files (latest follow-up).
- Coverage includes authenticated API/startup/pairing, backend capacity, four isolated workers,
  exact command acknowledgments, progress, complete versus 98%/stalled/incomplete results,
  native validation failure, cancellation/cleanup, scoped retention/missing media, stale
  generations, retry deadlines, service-worker wake/reimport, offscreen restart and runtime-only APIs.
- Backend adds downloaded-waiting and restart/missing-media/backoff regressions; retained Resume
  expectation updated to the corrected execution state. Existing orchestration suite remains intact.
- No live media, Chrome, browser restart or YouTube bandwidth tests were performed.

## 6. Static checks, build and deployment

Backend Ruff and strict mypy pass (87 source files); extension ESLint, Prettier, strict TypeScript
and Vite/content builds pass (only dependency annotation warnings). `git diff --check` passes. CLI is checked with
Ruff/mypy, `--help` and an authenticated deployed `queue status` read. No frontend source changes.

Deployed existing Compose project at **http://127.0.0.1:8080**. Backend image rebuilt; existing
frontend image reused. Existing application volume/configuration preserved; capacity remains 1.
Pre-upgrade consistent verified backup:
`/data/database/backups/app.c69c8aada94e4db9a7186e798894e0ef.db` inside application volume.
Migration advanced from `a2f3b4c5d6e7` to existing Phase 9.1 head `f9a1b2c3d4e5`.
Alembic check reports no new operations; SQLite integrity is `ok`. All 10 historical job payloads
and the one installation/pairing row match the backup. There are 303 JPEG/PDF files in the volume.
Readiness and authenticated queue/jobs reads through the frontend proxy pass with loopback Host.
Queue is paused; zero stream jobs were created by deployment verification. No pairing reset.

## 7. Acceptance status

Implementation/automated acceptance is ready for review. Complete video download → retention →
backend `downloaded` is exercised with mocked acquisition. Actual authorized video acquisition,
background execution, four-worker session isolation and Chrome lifecycle acceptance await the user.
Do not treat this report as successful live pipeline validation or approval for the next phase.

## 8. Memory and limitations

Active chunks and accepted Blobs share a **512 MiB logical media budget**. Full media is never
stored in IndexedDB, local storage, API messages or copied into the service worker. Original
read chunks are held until one Blob assembly, then chunk references are released. Completed
media is never silently evicted to admit another download. Exceeding the budget reports
`retention_limit`; cancellation/disconnection frees space. Backend retry budget remains authoritative.
Large videos or several completed retained videos can exhaust this Phase 9.2-only budget.

Synthetic Node evaluation with four 16 MiB Blobs: 64 MiB logical retention; sampled RSS rose from
137.08 MiB to 215.73 MiB (includes Node/TypeScript/runtime); overflow rejected; logical bytes after
cleanup 0. This is **not Chrome RSS measurement**. Blob assembly may transiently copy chunks,
and browser/SABR/network buffers add overhead. A 512 MiB logical cap is not a 512 MiB process cap.
Live Chrome memory/bandwidth measurements remain manual work.

Stalls, aborts, missing EOF, empty content and exact content-length mismatches fail. Bitrate-derived
estimates are never treated as exact totals. MP4 boxes/WebM EBML and native duration/resolution
metadata provide lightweight validation, not exhaustive decoding/FFprobe validation (Phase 9.4).
Some valid-but-unsupported native codecs or unavailable attestation sessions may fail conservatively.
Incomplete resume restarts from zero. Retention survives service-worker suspension, not browser
restart, extension reload, offscreen loss or Clear Connection. No durable video caching is claimed.
Timing/network/permissions/hidden-frame behavior still needs the user's Chrome verification.

## 9. Manual testing and pending work

1. Load/reload unpacked **`extension/dist`** in Chrome (120+). Keep the same extension installation
   to reuse pairing. Open popup; verify saved backend `http://127.0.0.1:8080`, or Save URL, Connect
   to Backend, then approve on dashboard Settings. No processing controls exist in the popup.
2. From repository root, use the CLI below. It prompts for the existing administrator token when
   `CAPTURE_ADMIN_TOKEN` is absent. Tokens are not command-line arguments or written to disk.
3. Create an authorized video job, start the backend queue, observe preparing/downloading and
   progress. Confirm no visible worker tabs, muted hidden playback, native 480p/360p resolution,
   and eventual backend `downloaded` with `retained_media_id` and null receipt. Leave it waiting:
   no second download, upload or completed status should occur.
4. Test Pause/Resume (partial download starts from zero), Cancel and backend-controlled Retry.
   Test service-worker suspension separately from full extension/browser restart. The latter
   must report missing media and honor backend backoff. Test four distinct authorized jobs after
   setting backend capacity to four; restore capacity one afterward.
5. Record popup logs, job JSON, any Chrome extension errors and Chrome memory/bandwidth observations.
   Keep acquired media/browser open if testing retention. Queue pause only stops new assignments;
   use each job's Pause/Cancel for active processing.

```sh
python3 scripts/stream_control.py --help
python3 scripts/stream_control.py create VIDEO_ID_11 "Authorized lecture"
python3 scripts/stream_control.py queue running
python3 scripts/stream_control.py jobs
python3 scripts/stream_control.py control JOB_UUID pause
python3 scripts/stream_control.py control JOB_UUID resume
python3 scripts/stream_control.py control JOB_UUID cancel
python3 scripts/stream_control.py control FAILED_JOB_UUID retry
python3 scripts/stream_control.py capacity 4
python3 scripts/stream_control.py capacity 1
python3 scripts/stream_control.py queue paused
```

Use an actual 11-character video ID and returned UUIDs. Each create invocation generates a fresh
request UUID; `--request-id UUID` supports an explicitly idempotent repeated request. CLI uses
existing administrator Bearer authentication, rejects redirects and preserves other backend settings
when changing capacity. The dashboard does not yet list/control stream jobs; use this CLI.
Pending: user live testing/feedback. Upload (9.3), full media validation/extraction (9.4), stream
dashboard integration (9.5) and Canvas removal (9.7) remain outside this phase.

## Manual-test follow-up — POC reuse and diagnostics (2026-11-30)

User's first live assignment `945a1a46-269d-4401-a092-b98d647888a2` paired/claimed correctly,
then failed acquisition. Read-only backend inspection confirmed `download_network_error`, four
failures and exhausted retry budget. The original generic popup message hid the execution phase;
the exact live root cause has not been established and successful acquisition is still unverified.

Reused the POC's service-worker credentialed watch-page fetch (instead of offscreen fetch),
card/progress/badge/byte-format UI and copyable compact log-panel layout. Backend assignments
supply cards; no URL queue, worker selector, local retry loop, save/open control or processing
buttons were imported. Session registration now obtains the verified offscreen context from
Chrome's context inventory, including when MessageSender omits documentId. Fixed reason/phase/
error-kind diagnostics preserve `worker_disconnected` and never display upstream signed URLs,
tokens or arbitrary exception messages. SABR, video-only selection and hidden iframes remain
adapted from the original POC; completion checks and bounded retention remain required changes.

Files added: `extension/src/stream/{failure,watch-page}.ts` and failure/watch-page/session tests.
Modified: stream controller/session/background and tests, popup HTML/CSS/TypeScript and tests,
this report, README, roadmap and changelog. Architecture and API shapes are unchanged; no
new dependency. No backend/deployment change was needed for this follow-up.
Final extension suite: **174 passed / 21 files**; ESLint, Prettier, TypeScript/Vite/content builds
and `git diff --check` passed. Previously recorded 236 backend tests remain applicable; backend
source did not change during this follow-up. No native Chrome operation or job mutation performed.

Reload the built unpacked `extension/dist`, preserving pairing. The failed test record is retained;
create a fresh job for `KJ0OdCpIcZ4` after reloading because that first record exhausted its
budget. Queue was last set running by the user; inspect with CLI `queue status` if needed. If
acquisition still fails, use **Copy Logs** and supply the first phase/reason line. Live acceptance
remains pending; stop for user testing/feedback. No later phase, commit, push or merge.

## Manual-test follow-up — session observation timeout (2026-11-30)

User's second job `7fad2619-fff2-4e50-9730-3b70aace8a77` timed out in session attestation.
Backend read-only verification: `awaiting_user_action`, `security_verification`, one failure.
That reason was incorrectly inferred from a generic timeout; no challenge was actually verified.
The worker card also discarded job identity when releasing the execution slot.

Removed the mandatory content-script handshake from observation: watch navigation binds its
nonce/video to the known offscreen parent document using Chrome webRequest metadata. Media
requests use that document or its proven parent/frame identity, accommodating different navigation
and committed document IDs. Normal browser tabs/foreign parents remain rejected. Existing optional
content-script registration can still supply matching identity; no new permission, dependency,
access-control bypass, independent queue or acquisition retry policy was introduced.

Timeout reports now distinguish `frame_observation_timeout`, `session_request_timeout` and
`session_attestation_timeout` from confirmed security failures. Only fixed diagnostic labels and
booleans are exposed; credentials/URLs remain inside Chrome. Backend still decides retries.
Released jobs retain their backend status/title/identity in the card, rather than appearing idle.
Reclaiming an assignment clears the old card error.

Modified files: `extension/src/stream/{observation,session,controller,failure}.ts`, corresponding
observation/session/controller tests, `extension/src/stream-background.ts`, and project documentation.
Verification: **182 extension tests passed**, ESLint, Prettier, strict TypeScript/Vite/content build
and diff whitespace checks passed. Backend/API/schema/deployment are unchanged; prior backend
verification remains applicable. No native Chrome operation or test-job mutation was performed.

Reload `extension/dist`, then resume the existing awaiting-action job using the CLI. No fresh job
is needed for this record. These automated checks reproduce identity variations, isolation,
timeout classification and card retention; they do not establish the exact live browser failure
or successful acquisition. Live acceptance remains pending user feedback; no later phase or Git
publication performed.

## CLI follow-up — optional confirmation and specific conflicts (2026-11-30)

Removed the mandatory `--authorized` CLI flag; legacy commands with the flag remain compatible.
Submitting `create` supplies the unchanged authorized-media API payload. Administrator token
and installation authentication are separate and unchanged; no backend authorization was disabled.
The CLI now displays bounded structured `capture_error` messages, with generic fallback for
arbitrary server/proxy bodies. This makes duplicate-job conflicts actionable instead of implying
an authentication failure.

Read-only inspection confirmed the user's 409: job `7fad2619-fff2-4e50-9730-3b70aace8a77`
for `KJ0OdCpIcZ4` remains `awaiting_user_action` (one failure). Creating another unfinished job
for the same video is correctly blocked. Reload the extension and Resume that record; neither
cancellation nor job mutation was performed by this follow-up.

Files: modified `scripts/stream_control.py`, README, roadmap, changelog and this report; created
`backend/tests/test_stream_control_cli.py`. No architectural/API/schema/dependency/deployment
change. Checks: **27 relevant CLI/stream tests passed**, five existing SWIG warnings; Ruff lint
and format passed; backend strict mypy passed (88 files), CLI strict mypy passed, CLI help and
`git diff --check` passed. Tests cover flagless and legacy create, retained Bearer headers,
actual 409 messages and suppression of unstructured error bodies. Extension code/build unchanged;
previous 182-test extension verification applies. Known limitation: live acquisition still awaits
manual verification; backend conflict resolution requires Resume or explicit Cancel. Pending:
user reload/resume/log feedback. No next phase, native Chrome operation or Git publication.

## Current follow-up — exact POC acquisition path and detailed tracing (2026-11-30)

User explicitly requested the tested POC download path after `session_request_timeout`, and
requested very detailed action/response logs. This section supersedes earlier experimental
nonce/document-handshake and navigation-binding descriptions above.

### Implementation and decisions

- Restored the POC's single pending resolver, one hidden attesting iframe, credentialed service-worker
  watch-page fetch, original mute helper/static framing JSON, protobuf SABR POST capture and explicit
  format mapping. No content-script handshake, document-ID binding or nonce match gates download.
  Native Chrome tab requests and offscreen's own frame-zero fetches remain excluded. An assigned
  worker waits only for the bounded resolution semaphore; no independent job/retry queue is created.
  Once a session resolves, acquisition runs in parallel with up to four backend-controlled workers.
- Required Phase 9.2 differences remain: no POC local queue/retry scheduler/save-to-downloads step;
  library segment retries disabled; EOF/exact-byte/container/native-metadata checks instead of 98%
  partial success; bounded retained media and authoritative backend reports/commands.
- Added centralized structured tracing with UTC millisecond timestamps, source context, request
  correlation IDs, job/worker/generation or acquisition IDs, action parameters and sanitized responses.
  Events cover pairing/backend HTTP requests/results/errors; runtime requests/results/errors;
  controller cycles, claims/reasons, instructions, commands/acks/backoff/lease cleanup; offscreen
  startup/wake/stop; iframe creation/load/error/removal; watch fetch/parse/format counts; every observed
  player request and rejection reason, protobuf/attestation byte counts and delivery; SABR HTTP
  request/result/error, every read chunk/EOF/stall/abort; validation and media retention/lookup/release.
- Logs persist through a serialized background store in trusted Chrome local storage. Offscreen and
  popup forward redacted records through runtime only. Storage writes are batched at 250 ms; history
  is bounded to 5,000 events and approximately 2 MiB (conservative UTF-16 estimate). Older events
  removed by the bound are counted explicitly. A popup displays the latest 200 events; **Copy Full
  Logs** exports all retained entries/counts; **Clear Logs** clears diagnostic history only.
- Logging suppresses raw request headers/bodies, credentials, PO tokens/configuration, signed URLs,
  raw HTML, complete media and arbitrary exception text. Numeric session byte counts, network
  status/error codes and structured failure kinds/phases remain. Log introspection/status reads and
  trace transport itself are excluded from recursive tracing. Bounded event data can show an explicit
  size/depth-limit marker; this is diagnostic metadata, not an unredacted packet capture.
- Previous backend failure reasons no longer appear as current errors during a fresh preparing
  attempt. The backend still owns the original failure history and transitions.

### Files, dependencies and verification

Created `extension/src/stream/{trace,trace-store}.ts` and trace tests. Updated stream session,
observation, acquisition, controller, retention, watch-page, offscreen and tests; background/API/popup
and tests; Vite manifest/public POC assets; synthetic retention evaluator and project documentation.
No dependency, backend API/schema/database/deployment change. Original standalone POC is unchanged.

**191 extension tests passed / 22 files**; ESLint, Prettier, strict TypeScript, Vite/content builds
and `git diff --check` passed. Tests exercise POC capture without document IDs/handshake, serial
resolution and waiting cancellation, four independent assigned downloads, persistence/recreation,
log bounds/drop counts, nonrecursive reads, secret redaction, correlated API records, full-history
copy and fresh-attempt error display. Obsolete document-binding tests were replaced with tests for
the now-authoritative POC observer; real-tab/frame-zero rejection and cancellation isolation remain.
The packaged static rule matches the standalone POC. No native Chrome or live media test performed.
Previously recorded backend verification remains applicable; backend source is unchanged here.

### Acceptance, limits and next manual test

Implementation and automated checks pass; successful live acquisition remains **unverified**.
Detailed tracing adds diagnostic overhead and retains only the stated bounded history. A service
worker/process crash may lose the last unflushed 250 ms. Complete media remains ephemeral even
though diagnostic history survives reloads. Future upload/extraction/dashboard work is not included.

Reload the existing unpacked `extension/dist`, preserving pairing. Resume the backend job when
eligible (or create a new record only if its retry budget is exhausted). Reproduce one attempt and
click **Copy Full Logs**. This build's early entries identify `strategy: stream_download_poc` and
`resolverLimit: 1`. Provide the full copied trace for any failure. No test job was created/resumed/
cancelled by this follow-up; no native Chrome, commit, push, merge or next phase performed.
