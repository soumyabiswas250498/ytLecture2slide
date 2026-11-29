# Phase 8.1A — Chrome extension capture proof of concept

Date: 2026-11-29 (Asia/Kolkata). **Implementation and initial real captures verified; full live acceptance pending.**
No claim of three successful lecture runs is made. No later phase is started.

## Branch and preserved baseline

`feature/chrome-extension-capture` starts at `8eef01c35ec06b065f04a27351cd1fd7bb207e30`.
The original branch was `feature/playwright-screenshot-pipeline`, with a clean working tree.
Inspection found no Playwright capture implementation in that commit: the last commit
contains downloader/pipeline fixes. It is also the local `main` baseline. The existing
Playwright dashboard E2E tests are retained. No commit, push, merge, reset or production
media cleanup was performed. Existing application routes and production outputs remain.

## Installation and configuration

1. Backend: Python 3.12 and uv, using the existing backend installation. Set
   `CAPTURE_ENABLED=true` and a random `CAPTURE_PAIRING_KEY` with at least 32 characters
   in your local environment. Generate one with Python's `secrets.token_urlsafe(32)`;
   treat it as a credential. The example configuration deliberately contains no key.
   Do not put Google credentials, cookies or tokens in this configuration.
2. In `backend/`, run `uv sync --locked`, `uv run alembic upgrade head`, then
   `uv run python -m app`. Back up an existing database before applying migrations.
   The additive migration creates only three POC tables. For an isolated validation
   run, set `STORAGE_DIR` to a disposable directory and unset any overriding
   `DATABASE_PATH`, `TEMP_DIR`, `FRAME_DIR`, `DOWNLOAD_DIR`, and `PDF_DIR`.
   Set `APP_ENV=test`, `SCHEDULER_ENABLED=false`, `CLEANUP_DRY_RUN=true`, and
   `AUTO_CLEANUP_ENABLED=false` to avoid unrelated scheduled/cleanup work during testing.
3. In `extension/`, run `npm ci`, then `npm run build`. The default backend origin is
   `http://127.0.0.1:8000`. Override at build time, for example
   `CAPTURE_BACKEND_ORIGIN=http://127.0.0.1:8080 npm run build` for Docker's nginx proxy.
   Only HTTPS origins or loopback HTTP origins are accepted. An origin has no path,
   query, fragment or credentials. Rebuild and reload the extension when changing it.
4. In **regular Chrome 116+**, open `chrome://extensions`, enable Developer mode,
   choose **Load unpacked**, and select this repository's `extension/dist` directory.
   There is no separate browser or browser profile. Loading this local extension is
   an explicit installation step; agent-operated installation requires confirmation.
5. Open one of the authorized lectures below in the existing authenticated session.
   Resolve login/verification manually if necessary. Select **360p, 480p or 720p** in YouTube's
   quality menu, allow a frame to buffer, and make the entire video visible. Close
   dialogs and move the pointer outside the player to avoid control overlays.
6. Open the extension popup. Pair using the backend key, typed or selected from a local key file (stored only as a derived
   installation token after registration). Confirm lecture capture permission, choose
   a strategy/test mode, and press **Start capture**. Close the popup during the run.
   No continuous lecture playback is needed: the content script pauses and seeks.
7. Use **Pause**, **Resume — access confirmed**, and **Cancel** as needed. Resume
   operates only on the original lecture ID and rechecks access. After a restart,
   reload, tab closure or interruption, open the original lecture and explicitly
   resume. Changing to another lecture requires starting a new job through the popup.
8. After completion, **Generate & save PDF** uses the existing backend generator.
   **Save measurements** exports frame metadata and strategy results as JSON.

The Docker configuration forwards POC settings to the existing backend. nginx has a
separate POC location with an 8 MiB request cap and 120-second timeouts; production API
limits/timeouts are unchanged. If increasing `CAPTURE_MAX_UPLOAD_BYTES`, also adjust
that nginx limit. Remote deployments require HTTPS at the reverse proxy. The default
Compose port binding remains loopback-only. The extension runs on the user's desktop,
not inside the Ubuntu container. No new backend runtime dependency is needed.

## Architecture and boundaries

- `extension/`: standalone Manifest V3/Vite/strict TypeScript build. Plain DOM popup
  UI; React is unnecessary for six controls. Shared Zod schemas validate boundary data.
- Content script: injected into the user-selected YouTube watch tab through activeTab;
  guards video ID, access errors, consent/dialogs, ads, protected media and buffer state.
  Pauses, seeks, and waits for `requestVideoFrameCallback` before frame acquisition.
- Service worker: credentials, backend API, tab identity, user controls, watchdog and
  state persistence. Generation IDs stop superseded loops. The offscreen document
  uses only `chrome.runtime` extension APIs; privileged operations run in the worker.
- Offscreen document: owns the loop, optional tab stream, canvas crop and one JPEG
  encode at quality 0.85. It runs across popup closure, sends heartbeats, and closes
  stream tracks when stopped. The content script encodes directly for strategy A.
- IndexedDB: pending JPEG Blobs and timestamp metadata indexed by job. Backend ACK
  precedes deletion. Interrupted uploads retry at most three times with 1s/2s backoff;
  failures retain the Blob and pause for explicit resume. Committed backend frames
  survive browser restart. Uninstalling an extension can erase its local outbox.
- Existing modular monolith: new API → capture service → repository/SQLite and local
  JPEG storage. Domain contracts have no HTTP/database dependencies. The existing
  PyMuPDF generator is injected into the capture service.
- Separate `capture_installations`, `capture_jobs`, `capture_frames` tables and
  `<STORAGE_DIR>/chrome-capture-poc/<job UUID>/` JPEG/PDF outputs. Production videos,
  extraction records, slides, discovery, dashboard, PDF library and downloader remain.
  POC PDFs intentionally do not appear in the production PDF library.

## Permissions and authentication

| Permission | Purpose |
| --- | --- |
| `activeTab` | User-invoked access to the intended watch tab; no blanket YouTube host grant |
| `scripting` | Inject the bundled content script after explicit invocation |
| `storage` | Installation token and progress in trusted extension contexts |
| `tabCapture` | Strategy B rendered-tab stream |
| `offscreen` | Canvas/DOM and optional stream processing outside popup lifetime |
| `alarms` | Detect a stalled/terminated processor and require explicit resume |
| One backend host origin | Authenticated requests only to the configured backend |

No cookies, history, downloads, broad `tabs`, `<all_urls>` or Google-account permissions.
Credentials never enter content-script messages. Fetch uses `credentials: omit` and
rejects redirects. Pairing requires a bootstrap bearer key; registration issues a random
per-installation bearer token, and the database stores only its SHA-256 hash. Re-pairing
rotates that installation's token. Bootstrap-key possession authorizes installation
registration; keep it private. Jobs require matching installation ownership for reads,
uploads, updates, metrics and PDFs. Disabled POC routes return 404. There is no pairing
rate limiter or user-account management in this isolated POC; do not expose the pairing
endpoint publicly without deployment access controls.

Screenshot input is bounded while streaming, restricted to JPEG, checked for header
pixel limits before decoding, decoded to verify dimensions, and checked against the
job's timestamp schedule and a 0.3-second seek tolerance. Files publish with an fsynced
temporary file and atomic replace. SQLite transactions serialize mutations; unique
(job, timestamp) keys and hashes make identical retries safe and conflicting bytes an
error. A published file without a committed row is safely overwritten on retry. Existing
frame hashes are rechecked before PDF generation. The original JPEG is embedded without
recompression. No source video is downloaded or deleted. No LLM/OCR, FFmpeg, WebCodecs,
OpenCV, deduplication, reconstruction or image enhancement is used by this POC.

## Capture strategies and recommendation

| Strategy | Implementation | Evidence and limitations |
| --- | --- | --- |
| A: video + canvas | Draw intrinsic video frame, cap at 720p, JPEG 85 once | Implemented; live CORS result pending. Tainted-canvas errors are reported; browser protections remain enabled. |
| B: tabCapture | User-invoked stream ID passed from worker to offscreen, video-only local MediaStream, crop by CSS geometry | Implemented; actual background reliability/permission lifetime pending. The offscreen display video runs, while the source lecture stays paused. No recording or raw-stream download. |
| C: captureVisibleTab | Verify intended active/focused tab, PNG viewport capture, crop, JPEG 85 once | Implemented; live quality pending. Minimum 600ms between calls; requires foreground tab. Checks tab identity before/after capture and discards images if it changes. |

Automatic mode tries A, then B, then C. A falls back only for canvas security/readback
restrictions. Access, protected/blank frames, ads, stale frames or changed geometry pause
instead. B cannot fall through to C after protected/blank/access/stale-frame failures.
Each strategy can also be selected explicitly to compare the same lecture/test mode.
The popup records each strategy's latest result; per-frame timings identify the successful
strategy. Capture timing includes unsuccessful preceding attempts in automatic mode.

**Provisional recommendation:** use A if it is permitted and reliable on the authorized
lecture; otherwise evaluate C as the simplest rendered-tab fallback for foreground use.
B adds stream lifecycle/permission complexity and is justified only if background capture
proves necessary and reliable. This recommendation is architectural, not a benchmark result.
Do not replace the legacy pipeline until live tests and user acceptance are complete.

Crop boundaries use `getBoundingClientRect`, intrinsic aspect ratio and centered
`object-fit: contain` geometry. Pixel scale comes from actual bitmap dimensions divided
by CSS viewport dimensions, accounting for zoom/DPR without applying them twice. Boundaries
round outward to preserve edges. Only player-imposed letterboxing is excluded; bars already
encoded into the video are retained. Crops never upscale and cap at natural resolution/720p.
YouTube's `object-fit: cover` on rounded/nonmatching element dimensions was observed during
real testing. The initial guard correctly stopped before taking a clipped screenshot. The
content script now temporarily normalizes cover/fill to `contain` when needed, preserving
all source edges and restoring the original inline setting when released. Identity/positive
uniform transforms are supported; rotation, skew, mirroring and distortion are rejected.
Clipping, unsupported object position and aspect mismatch stop capture instead of silently
truncating content. Partially offscreen frames require viewport/player resizing,
not manual crop coordinates.

## API contract

All routes are under `/api/v1/capture-poc`. Every route except registration requires
`Authorization: Bearer <installation token>`. Registration uses the pairing key instead.
JSON models reject unknown fields. Job IDs and installation IDs are UUIDs.

| Method/path | Request / result |
| --- | --- |
| `POST /register` | `{installation_id}` → `{token}`; re-registration rotates credential |
| `GET /health` | Authenticated backend/installation health and 60-second interval |
| `POST /jobs` | `{request_id,video_id,title,duration,authorized:true,timestamps?}` → job; same request ID/content returns same job |
| `GET /jobs`, `GET /jobs/{id}` | Owned jobs / durable status, schedule, committed timestamps |
| `PATCH /jobs/{id}` | `{status,message?,access_confirmed?}`; capturing requires explicit confirmation |
| `PUT /jobs/{id}/screenshots` | Raw `image/jpeg`; query: timestamp, actual_time, width, height, strategy (`canvas/tab/visible`), seek_ms, capture_ms |
| `POST /jobs/{id}/complete` | Requires every scheduled frame; identical retry is safe |
| `POST /jobs/{id}/pdf` | Completed job → validated atomic PDF using original JPEG bytes |
| `GET /jobs/{id}/pdf` | Authenticated PDF file download |
| `GET /jobs/{id}/metrics` | Frame dimensions/timings/bytes, elapsed time, PDF size, intervention count |

States: ready, capturing, paused, awaiting_user_action, completed, failed, cancelled.
The service validates transitions. `CAPTURE_CONCURRENT_LIMIT` (default 1, maximum 3) bounds running captures across
installations. One unfinished job per installation prevents duplicate
capture starts; simultaneous create retries are serialized. Failed jobs can be resumed only
when no other job for the same installation is active. PDF generation is serialized with
POC database mutations; this is a deliberate POC simplification rather than a production
multi-user job queue. No dashboard API contract has changed.

## Authorized live test matrix

The user supplied these URLs for real capture tests:

| Lecture | Single frame | 10 random frames | Full capture | PDF | Recovery |
| --- | --- | --- | --- | --- | --- |
| https://www.youtube.com/watch?v=KJ0OdCpIcZ4 | Passed | Passed (10/10) | Pending | 1-page + 10-page validated | Popup closure passed; other recovery pending |
| https://www.youtube.com/watch?v=Y0WVP4xzAR0 | Pending | Pending | Pending | Pending | Pending |
| https://www.youtube.com/watch?v=jjsNByVZHlo | Pending | Pending | Pending | Pending | Pending |

The first lecture duration is 4,833.021 seconds (1:20:33). The other durations, and which
video satisfies the two-hour test, remain unverified. Native Chrome was detected running in the regular profile. Browser automation
bridge inventory reported `The browser access host is unavailable`; native app observation
worked. The user approved installation and live tests, and the unpacked extension was installed
and enabled in the existing regular Chrome profile. The popup displayed **Backend connected**
after pairing through a local key file. The first lecture played in the existing authenticated
YouTube session; 720p was selected through YouTube's UI. No Google sign-in, access restriction
or security challenge was automated. After popup closure, native automation repeatedly returned
`cgWindowNotFound` (including fresh handles/runtime reset); the user was asked to focus Chrome's
main window. The running capture itself completed successfully in the background. Further
browser actions are waiting for that manual focus step.

## Measurements and verification

Initial real capture/PDF measurements are available below. Full lecture durations, Chrome
CPU/memory and total playback network usage remain unmeasured. Automated fixture timings
are not lecture benchmarks.

For each live run save the exported measurements, note Chrome version/OS, strategy,
viewport, zoom/DPR, selected playback resolution, duration, frame count/dimensions and visual inspection
results (small text, diagrams, all four edges). The export supplies average seek/capture
time, acknowledged JPEG payload bytes, elapsed wall time including pauses, intervention
count and PDF size after generation. Use Chrome Task Manager/Activity Monitor for CPU and
memory; use DevTools Network or OS network monitoring for playback plus upload traffic.
Uploaded JPEG bytes alone are **not** total network usage. Export immediately after
completion/PDF generation; elapsed time is capture-job wall time, not PDF runtime.

Progressive procedure: pair/health → single frame → 10 random seeks → full two-hour lecture
→ all three lectures → PDFs → interruption/recovery. Test network loss before/after an
upload ACK, backend restart, pause/cancel during a seek, worker stop, browser restart, tab
closure, navigation, ads and buffering. Verify no missing timestamp and no duplicate rows,
and confirm local pending Blobs persist until acknowledged. Test background B separately;
foreground C must pause when the intended tab is inactive. Record whether one invocation
permits a whole job and whether another lecture/tab requires another invocation. The
implementation always requires explicit Start/Resume for a new tab/video; Chrome's actual
permission lifetime remains a live test question.

### Initial live results (regular authenticated Chrome, strategy A)

| Measurement | Single frame | 10 random seeks |
| --- | --- | --- |
| Backend job | `955f8d31-cd5b-47c1-b159-f4484482f3e7` | `d0f67e34-465a-470f-a9bc-dc0418f569cc` |
| Frames acknowledged / requested | 1 / 1 | 10 / 10 |
| Dimensions | 1280×720 | 1280×720 for all 10 |
| Average seek time | 47.5 ms | 473.29 ms |
| Average capture time | 32.60 ms | 32.45 ms |
| Capture job elapsed | 0.157 s | 5.469 s |
| JPEG upload payload bytes | 171,818 | 1,699,656 |
| PDF pages | 1 | 10 |
| PDF size | 174,209 bytes | 1,712,943 bytes |
| PDF generation + validation | 0.014 s | 0.070 s |
| Backend intervention count | 0 | 0 |

These are actual initial runs, not estimates for a full lecture. The 10 timestamps were
`1293, 232, 3180, 3965, 4187, 1286, 3005, 340, 2702, 1377` seconds, in that random order.
The lecture stayed paused between seeks. Closing the popup did not stop processing. One
explicit Start invocation ran the entire ten-frame job. No reauthorization was needed
between its random seeks; new-video/tab permission lifetime is not yet verified.

The first JPEG was visually inspected: all four frame edges, the lecturer, the slide and
its source footer are preserved at 1280×720. Source occlusion by the lecturer is retained;
no reconstruction/enhancement is applied. Strategy A succeeds without a canvas security
failure on this lecture. B/C are still untested. The two PDFs were generated from these
real JPEGs through the existing backend `CaptureService` / `PyMuPdfGenerator` public Python
interfaces, then independently checked for page counts and embedded dimensions. The
extension PDF button/download flow is still pending live verification.

Initial preflight failures exposed YouTube's cover layout; this was fixed before these
successful jobs. Those development attempts are not counted as completed jobs or security
interventions. Raw measurements and all captures are retained under ignored
`storage/chrome-capture-validation/`. The validation backend uses an isolated database,
cleanup dry-run and disabled scheduling on loopback port 8000. Production data was not
migrated or modified. Real HTTP readiness, bootstrap registration and token-authenticated
health each returned 200; no credential values are recorded in this report.

### Automated verification (actual results)

| Check | Result |
| --- | --- |
| Backend `uv run --offline pytest -q` | 297 passed in 49.65 s; 5 PyMuPDF/SWIG deprecation warnings |
| Backend Ruff check / format check | Passed; 95 files formatted |
| Backend strict mypy | Passed; 95 source files |
| Alembic upgrade/head/schema check | Passed in regression suite and isolated validation startup |
| Extension Vitest | 45 passed across 5 files (including resolution follow-up) |
| Extension strict TypeScript + Vite build | Passed; installable `extension/dist` generated |
| Extension ESLint / Prettier | Passed |
| Existing dashboard Vitest | 61 passed across 13 files |
| Existing dashboard ESLint / Prettier / TypeScript / production build | Passed |
| `docker compose config --quiet` / `git diff --check` | Passed |

Builds emit dependency comment-annotation warnings; the dashboard also emits its existing
large-bundle advisory. A jsdom navigation-not-implemented diagnostic appears during the
passing dashboard suite. No test failure is hidden. Managed-browser Playwright capture
was not used; real capture verification used regular Chrome as requested. Docker rebuild
and live container recreation were not performed in this phase.

## Acceptance status and known limitations

- Code implemented: regular-profile extension packaging, three strategies, random seeks,
  full-frame crop, durable authenticated transfer, existing PDF generator, intervention
  states, local outbox and restart recovery path.
- Verified automatically: boundary math, authentication/ownership, state validation,
  timestamp completeness, idempotent uploads/job creation, malformed/oversized image
  rejection, exact JPEG preservation in PDF, persistence/retry logic and migration schema.
- Verified live so far: unpacked installation in regular Chrome, existing authenticated
  playback on the first lecture, 720p selection, one frame and ten random paused seeks,
  exact schedule completeness, transfer after popup closure, visual inspection of the
  first frame, and validated PDFs from actual captured JPEGs.
- **Not accepted yet:** full lecture capture, full two-hour job, three completed lecture
  jobs, B/C comparison, broader recovery tests, extension PDF button/download flow, CPU/
  memory and total network benchmarks. Native browser control currently needs the user's
  main-window focus step.

YouTube quality selection is a manual prerequisite; the extension accepts decoded 360p, 480p or 720p at start/resume and after each seek, and
never relies on undocumented player quality controls. The published IFrame API's quality
setter is unsupported. DOM selectors/ads detection are conservative and can change. The
extension does not solve challenges, skip ads or remove access restrictions. Source seeks
may need initial buffering/user playback before starting. A black educational frame is
preserved by pausing for review, not silently omitted. Visual scene similarity is not
used to discard screenshots. Rendered strategies can include player overlays; live visual
inspection is required. Exact correctness of tab-stream compositor synchronization and
background frame delivery cannot be certified by mocked tests. C has an unavoidable API
limitation: Chrome chooses the active tab at capture time, so a tab switch racing the call
can acquire a transient unrelated bitmap; post-checks discard it without persistence or
upload. Keep the intended tab active while testing C. A/B target a specific video/tab.

Temporary Blobs and POC outputs are not automatically purged. Cancelled pending screenshots
remain recoverable locally; completed acknowledged screenshots exist on the backend. Do not
uninstall/clear extension storage until any needed pending data has been recovered. This POC
has no outbox export/import interface. Storage quota failures stop processing and surface an
error. Long PDF generation holds the POC write transaction and can delay other POC requests.
HTTPS termination, pairing access control, resource monitoring and capture permission
lifetime must be validated in the deployment environment.

## Completion report

1. Implementation: isolated extension + backend capture/PDF path; live POC acceptance open.
2. Files: new `extension/` source/build/test configuration; backend `api/capture.py`,
   `domain/capture.py`, `services/capture.py`, `repositories/capture.py`,
   `infrastructure/capture_models.py`, `infrastructure/capture_images.py`, migration
   `c8a1b2c3d4e5_chrome_capture.py`, and `tests/test_capture.py`. Modified backend
   config/error/app/migration wiring and expected schema test; `.env.example`, Compose,
   nginx POC location, README, architecture, roadmap, changelog, and this report.
3. Decisions: activeTab programmatic injection; offscreen orchestration; SQLite uniqueness
   and serialized mutations; IndexedDB Blob outbox; reuse injected PyMuPDF generator;
   no React for the compact popup; manual 360p/480p/720p selection prerequisite.
4. Dependencies: extension Zod for validation; Vite/TypeScript/Chrome+Node types for build;
   ESLint/Prettier/Vitest for checks; fake-indexeddb for durable-outbox tests. Existing
   versions are reused where applicable. No backend runtime dependency added.
5. Tests: automated and initial live results above; full Chrome runs remain pending.
6. Lint/types: passed as recorded above.
7. Acceptance: automated implementation checks only; live criteria not yet satisfied.
8. Limitations: documented above; no fabricated performance or sign-in results.
9. Pending: remaining progressive tests on the three authorized URLs,
   real benchmarks, strategy recommendation backed by evidence, and user acceptance.

## Primary references

- [Chrome tabCapture: user invocation and worker/offscreen stream IDs](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)
- [Chrome offscreen: DOM support and runtime-only extension APIs](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- [Chrome tabs: captureVisibleTab and two-calls-per-second limit](https://developer.chrome.com/docs/extensions/reference/api/tabs)
- [YouTube IFrame API: playback quality functions no longer supported](https://developers.google.com/youtube/iframe_api_revision_history)

## Follow-up — lower playback resolutions (2026-11-29)

360p and 480p are now accepted alongside 720p. A shared resolution policy validates
start/resume and every seek. All strategies retain the native source resolution or
a smaller rendered size; 360p/480p frames are never enlarged to 720p. JPEG quality
remains 85. Unsupported resolutions still pause with actionable selection guidance.
No backend/API/schema/dependency changes are required. Historical live measurements
above remain 720p results; lower-resolution live capture is not yet verified.

Browser testing remains incomplete: the computer-use tool ended the previous session
because the current browser URL was disallowed. No attempt to bypass that restriction
was made. The main-window focus request recorded above describes the earlier issue,
not the latest blocker.

Follow-up completion report:

1. Implemented: accept 360p/480p/720p and preserve native or smaller output dimensions.
2. Created `extension/src/resolution.ts` and `resolution.test.ts`; modified controller,
   offscreen runner, content capture, crop geometry and popup guidance. Updated README,
   PLANS, CHANGELOG and this report. Generated build output remains ignored by Git.
3. Architecture: one shared resolution policy; existing capture/backend boundaries retained.
4. Dependencies: none added.
5. Tests: extension Vitest — **45 passed across 5 files** (13 new resolution cases).
   Backend/dashboard suites were not rerun for this extension-only change; their prior
   recorded results are unchanged.
6. Checks: strict TypeScript/Vite build, ESLint, Prettier and `git diff --check` passed.
   Existing dependency comment-annotation warnings remain non-fatal.
7. Acceptance: supported resolution validation and no-upscale regression cases pass.
8. Limitations: no live 360p/480p runs performed; the browser automation restriction remains.
9. Pending: reload the unpacked extension and verify authorized lectures at the added
   resolutions. Full Phase 8.1A acceptance remains pending; no later phase started.

## Follow-up — 409 on Start (2026-11-29)

The running backend's access log showed `POST /jobs` returning 409. SQLite inspection
found an existing `awaiting_user_action` job with 66/81 committed timestamps, through
3900 seconds. It had paused on `Rendered frame is stale; resume to retry this timestamp`
before the 3960-second capture. No screenshots were lost. Starting a second job was
correctly rejected; the extension incorrectly replaced the useful backend explanation
with generic connection/credential advice.

1. Implemented: surface bounded, schema-validated `capture_error` messages; preflight
   owned unfinished jobs on Start; recover their progress and guide explicit Resume or
   Cancel. Handle a race-time 409 the same way. No capture resumes automatically.
2. Files: created `extension/src/jobs.ts` and `jobs.test.ts`; modified `api.ts`,
   `api.test.ts`, `controller.ts`, README, PLANS, CHANGELOG and this report.
3. Architecture: existing job API and single-job ownership invariant retained. A recovered
   running session keeps its original tab and generation; no backend state is rewritten.
4. Dependencies: none added; no backend/API/schema changes.
5. Tests: extension Vitest — 53 passed across 6 files (8 added regression cases).
6. Checks: strict TypeScript/Vite build, ESLint, Prettier and diff whitespace checks passed.
7. Acceptance: specific error reporting and unfinished-job recovery pass automated tests.
8. Limitations: live browser reproduction after the fix was not run; previous browser
   automation restrictions remain. Backend/dashboard tests were not rerun because their
   code is unchanged.
9. Pending: reload the unpacked extension, open the original lecture, and select Resume
   to retry the missing timestamp. The 66 screenshots and pending image outbox remain
   intact. Full POC acceptance and broader recovery tests remain pending.

## Phase 8.2A cleanup follow-up (2026-11-29)

The user accepted the Canvas POC direction and authorized legacy cleanup. Earlier acceptance
status and strategy comparisons in this document are historical evidence. Current code uses
Canvas only; B/C, rendered bitmap crop, strategy selection and fallback are removed. Native
360p/480p/720p capture, JPEG 85, paused seeking/readiness, authenticated transfer, pending
IndexedDB recovery and explicit Resume remain. Historical strategy tags remain readable for
pending screenshots; new/resumed capture always uses Canvas. See
[Phase 8.2A report](PHASE8_2A_REPORT.md) for verification actually performed after cleanup.
