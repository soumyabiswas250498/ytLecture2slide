# Manual acceptance bug fixes — safe checkpoint

Date: 2026-11-30 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

**This task is partially complete.** Issues 1, 2, 4, 5 and 6 have implementations and passing
focused automated coverage. Issue 7's normal terminal cleanup passes automated coverage and
live completion checks; a missing-ownership-marker case still requires review. Issue 3 has a
confirmed paused-decoding cause and bounded recovery implementation, but fresh background
startup remains unreliable. Do not treat this checkpoint as production acceptance.

The requested execution order was followed: 1 → 2 → 4 → 5 → 6 → 7, with automated checks
before beginning native Chrome investigation of 3. The user then reported only 10% usage
remaining, so live experiments were stopped and this checkpoint was preserved. No next phase,
commit, push, merge, reset or concurrency increase was performed.

## Issue 1 — metadata overflow

- Problem/root cause: the shared metadata grid used an unconstrained `auto` value column and
  right-aligned values; the shared Radix content had no available-height limit or scrolling.
  Long descriptions could expand beyond the viewport or crowd labels.
- Implementation: retain Radix collision positioning/padding; constrain content to Radix's
  available height and viewport width, scroll internally, use two bounded grid columns,
  left-align values, preserve newlines and wrap arbitrary long text/URLs. The shared primitive
  and DetailsPopover are the only information-popover implementation found by the audit, so
  capture statistics inherit the same fix.
- Files: `frontend/src/components/ui/popover.tsx`,
  `frontend/src/components/shared/details-popover.tsx`, its test, `frontend/e2e/videos.spec.ts`.
- Regression: bilingual Bengali/English text, long URL, 50 repeated description paragraphs,
  real popup bounds at 1440×600 and 375×600, horizontal containment and actual vertical scroll.
- Results: focused Vitest and local/Docker Playwright pass. No separate native visual acceptance
  of every metadata row was performed. Status: implemented and automatically verified.

## Issue 2 — close worker chat

- Problem/root cause: preparation never invoked YouTube's chat collapse control.
- Implementation: preparation alone calls `closeWorkerChat`; click the containing page's
  native `#show-hide-button button` only for an expanded `ytd-live-chat-frame`. Do not access
  the cross-origin iframe. Check immediately and at 1/3/8 seconds for lazy initialization;
  cancel remaining checks after a click or restoration. Absent/collapsed chat is harmless.
  No observer or continuous polling was added, and personal tabs receive no preparation call.
- Files: `extension/src/chat.ts`, `chat.test.ts`, `content.ts`.
- Regression: exactly one native toggle, already collapsed chat, delayed chat, no chat, timer
  cancellation. Extension suite passes. Native inspection of the investigation lecture showed
  the chat frame's `collapsed` attribute; its replay opener remained available.
- Limitation: initialization later than the bounded eight-second window is left alone rather
  than blocking capture or introducing a permanent observer. Status: implemented.

## Issue 4 — explicit connection workflow

- Problem/root cause: popup combined saving a typed URL with pairing and lacked a clear/reset
  action; duplicated connection presentation made intermediate states unclear.
- Implementation: configuration → saved URL → authenticated connected states. Save URL validates
  and persists only; Connect to Backend starts the existing dashboard approval flow. Validate
  credentials against the authenticated workers endpoint, including on worker startup. A token
  by itself is insufficient. A 401/403 returns to the saved URL and removes invalid local auth;
  transient network failures retain credentials. Preserve old installations using the build's
  origin even if they predate explicit URL saving.
- Clear Connection stops workers, awaits in-flight loops, recovers/verifies and closes owned
  tabs, then removes only local URL/auth/pairing state. It never calls backend data deletion or
  installation revocation. Keep worker preference and installation identity. If ownership
  cannot be proved, clearing reports the error and preserves the evidence/configuration.
- Persist the short-lived private pairing request in trusted extension storage so an awakened
  service worker can resume polling; delete it on termination. A pairing generation prevents
  a late approval from restoring credentials after Clear Connection.
- Files: `extension/src/connection.ts`, `connection.test.ts`, `popup.ts`, `popup.test.ts`,
  `popup.css`, `worker.ts`, `popup.html`, worker/tab lifecycle tests.
- Regression: URL configuration versus saving, no automatic pairing on Save, pending/rejected/
  expired/error restoration, revocation/factory-reset credentials, transient errors, validated
  startup, and popup Clear presentation. All pass. Native reload repeatedly restored the
  existing authenticated port-8080 pairing. Clear/re-pair was intentionally not run on that
  installation because preservation was requested. Status: implemented; destructive local
  clear behavior relies on isolated regression coverage, with ownership limitation above.

## Issue 5 — worker preference

- Problem/root cause: the select's initial HTML default was the sole preference source.
- Implementation: validate/persist `selectedWorkers` in Chrome local storage independently of
  connection state. Default to one only for absent/invalid preferences; support every integer
  1–4, including three. Restore before enabling selection. Backend health and authentication
  determine actual pool capacity without rewriting preference. Display selected count, actual
  assigned workers and pool slots separately.
- Files: `worker-preference.ts`, `worker-preference.test.ts`, `popup.ts`, `popup.test.ts`,
  `connection.ts`, `connection.test.ts`, `worker.ts`, `popup.html` under `extension`.
- Regression: each supported value, absent/malformed/out-of-range values, persistence independent
  of pairing, preference four with backend capacity one. All pass. Native reload restored one;
  an actual Chrome restart/preference-four live test was not performed. Status: implemented.

## Issue 6 — action icons

- Problem/root cause: Videos rendered its own extra queue button after cancellation alongside
  shared recapture controls. Queue and screenshot preview both used Camera; recapture used Play.
- Implementation: remove the duplicate cancelled-row queue implementation; use Play for queue/
  resume, RefreshCw for recapture, Square for cancel, Images for screenshots, RotateCcw for retry,
  FileText for PDF preview, ExternalLink for YouTube, Download and Trash2 for their actions.
  Existing shared CaptureActions serve both Videos and Jobs. Shared ActionLink applies the same
  Button size/border/hover styling to icon links. Terminal failed jobs no longer offer Cancel;
  screenshot preview requires committed images. Screenshot-viewer navigation/retry controls
  already have visible descriptive text and did not need a second action implementation.
- Files: `frontend/src/components/shared/action-button.tsx`,
  `features/videos/videos-page.tsx`, `features/capture/capture-controls.tsx`,
  `features/library/pdf-library-page.tsx`, `features/jobs/processing-jobs-page.test.tsx`.
- Regression: terminal recapture/preview SVG identity, tooltip/accessibility labels and absence
  of inapplicable/duplicate actions; existing Videos, Jobs, Library and viewer tests. All pass.
  Native dashboard was refreshed to the deployed assets. Status: implemented.

## Issue 7 — terminal worker cleanup

- Problem/root cause: cleanup accepted only a successful screenshot-completion flag. Cancelling
  a backend job erased assignment identity along with its lease, so the worker received 409 and
  could not confirm cancellation. A detached paused/intervention tab also needed later checking.
- Implementation: preserve the last job assignment identity when releasing its lease. Existing
  instructions can return an inactive job's status only to that same installation/worker/
  generation, with an empty assigned batch. Cleared leases still forbid uploads, heartbeats
  and completion mutations. Response schema and route remain unchanged; no migration is needed.
- Use one shared close-status predicate for completion/PDF processing, cancellation, terminal
  failure and backend requeue after recoverable failure. Detach a slot before intentional
  removal; release its heartbeat and layout. Worker-one's existing idle loop reconciles retained
  tabs, avoiding a second cleanup timer. Keep genuinely paused/intervention tabs available.
  Verify URL and session marker before removal; never adopt or close personal tabs by title.
- Files: `backend/app/services/capture.py`, `backend/tests/test_capture_orchestration.py`,
  `extension/src/contracts.ts`, `worker.ts`, `worker-tabs.ts`, and lifecycle/tab tests.
- Regression: cancellation, terminal failure, intentional versus unexpected closure, worker
  reassignment, paused-later-cancelled cleanup, clear-only-owned tabs, missing marker protection,
  wrong installation/generation and rejected post-release mutations. All pass.
- Live: two completed investigation jobs closed their capture tabs; PDF generation completed.
  Later startup failures left a retained tab when its marker could not be verified. The guard
  refused deletion and no ownership evidence was fabricated. Historical records/media remain.
- Status: ordinary terminal cleanup implemented and verified; full live failure cleanup is
  incomplete for the missing-marker case. Retained tabs are reconciled only while workers run;
  stopped workers leave them for review or the next start.

## Issue 3 — buffering and capture stalls (investigated last)

### Confirmed evidence and implementation

A native regular-Chrome experiment on `sh9ucCKsXgk` showed document complete, player/video present,
readyState **4**, networkState **2**, paused true, seeking false, currentTime **60**, decoded size
**854×480**, seekable range **0–4726.021**, and buffered ranges including **60–77.999999**.
A newly requested decoded callback remained absent in the paused probe. Brief muted playback
released it immediately: decoded mediaTime **120.033333**, currentTime approximately **120.0283**;
the callback paused playback again. The backend's retry workflow had moved the requested seek
from 60 to 120 between probes. This is evidence of a paused compositor/decoder wait, not a claim
that currentTime or seeked alone proves a frame.

`seekDecodedFrame` now gives paused presentation one second, then permits one muted playback
window of at most three seconds inside the original 30-second deadline. Only a finite decoded
mediaTime within 0.3 seconds, stable requested currentTime, sufficient data and no seek can
succeed. Pause inside the valid callback and revalidate stability. Reject overshoot/nonfinite
frames, denied playback and persistent waits; cancel callbacks/listeners/timers and pause late
play completions. Backend retry policy still owns retry scheduling and missing timestamps.
No stale frame, false completion, skipped timestamp or relaxed validation is accepted.

`seek` permits entry during temporary buffering so the bounded decoder recovery can run.
Inspection/canvas still require media data. Remove the side-effecting play attempt from the
snapshot validator and the arbitrary quarter-second quality nudge. Re-query the dynamically
created quality menu. Tab readiness now rejects an initial complete `about:blank` document or
pending URL; stamp only the actual intended lecture. Explicitly request the last normal Chrome
window for new tabs. These tab-start safeguards are regression-covered; their relationship to
all live startup failures is not proven.

Files: `extension/src/decoded-frame.ts`, `decoded-frame.test.ts`, `content.ts`, `worker-tabs.ts`,
`worker-tabs.test.ts`. Regression: original strict proof/stale/deadline tests plus recovery,
overshoot, persistent buffering, denied play, insufficient media data and late play cleanup;
actual watch-document loading and normal-window selection. Extension suite: 123 passing.

### Live runs and limits

| Controlled job | Actual result |
| --- | --- |
| `1f0cf0b8-5c67-43a5-a0fd-473fcab81943` / jjs | Baseline before decoder change: 0/60/120/180/1200, 5 screenshots, completed 488,621-byte PDF; one startup retry; tab closed. Initial native attempts to inspect/activate the tab mean this is not clean unattended evidence. |
| `5d1bdea2-6cbf-440f-97dd-a44535249e9d` / sh9 | Initial probe saved 0/60/180 and rejected a stale 120 frame; paused safely. Subsequent corrected background run completed missing 120/600/1200 without foreground activation or manual playback, six-page PDF **639,638 bytes**, tab closure. Its final attempt needed one startup retry. Assignment generation 10 includes earlier interrupted/failed investigation attempts; it is not ten retries in the successful run. |
| `347f4239-af85-4870-b431-5b7ee3afb9a9` / sh9 | Final fresh-tab run: **failed**, 0/5 frames, startup budget exhausted (4), generation 4, no PDF. Last backend error: **Tabs can only be moved to and from normal windows.** |

The first PDF size above must be read as a recorded artifact measurement, not a throughput
claim. Both completed PDFs were opened with PyMuPDF: exact expected page counts and exactly one
embedded image per page; every raw image stream equals its chronological committed JPEG byte
for byte. These checks establish PDF integrity, not independent visual accuracy of every lecture
question. No final independent foreground reference or contact-sheet visual audit was performed.

Additional native trace: a background watch document could be complete while its video had
readyState **0**, networkState **2**, NaN duration, zero dimensions and pending playback.
Some retained documents had no current content listener or ownership marker. Manual reinjection
installed the listener and muting, but did not establish reliable metadata startup. Normal-window
creation was added, but grouping/recovery across pre-existing nonstandard windows remains a lead:
the final error proves a tab-group operation encountered a non-normal window; it does not prove
that all metadata failures have that cause. The marker-loss cause is also unconfirmed.

The page console showed refused DoubleClick/Google Ads requests. No causality with media loading
was established. Page/worker state, backend instructions, missing-frame retries, seeks, playback,
buffered/seekable data, decoded callbacks and relevant console errors were inspected. A complete
network waterfall/YouTube streaming transport diagnosis was not obtained. No two/four-worker
live check was run because fresh single-worker startup is not reliable. Capacity stays one.

**Status: partially fixed; fresh unattended startup and complete Issue 3 acceptance remain open.**

## Verification actually executed

| Check | Result |
| --- | --- |
| Backend Pytest | **213 passed**, 33.22s; five existing PyMuPDF/SWIG warnings |
| Frontend Vitest | **55 passed**, twelve files |
| Final extension Vitest | **123 passed**, twelve files |
| Local isolated Playwright | **13 passed** full suite, then **1 passed** added bilingual overflow test |
| Docker isolated Playwright | **14 passed**, dedicated project/volume on port 18080 |
| Ruff lint / format | Passed; 84 files formatted |
| Strict Mypy | Passed; 81 configured files |
| Frontend ESLint / Prettier / strict TypeScript / production build | Passed |
| Extension ESLint / Prettier / strict TypeScript / both production builds | Passed, port-8080 build |
| Fresh Alembic upgrade/check | Passed in temporary storage; no new operations |
| Deployed Alembic check / Compose validation | Passed |
| Docker images / deployed readiness | Rebuilt, existing-volume deployment healthy at 8080 |
| Database integrity | SQLite quick_check: **ok** |
| Original media SHA-256 preservation | **95/95 unchanged**, both immediately after deployment and at final checkpoint |
| PDF image-stream verification | Both completed investigation PDFs pass exact JPEG/page checks |
| Git whitespace | Passed after final documentation |

Existing nonfatal warnings: jsdom does not implement link navigation; Vite reports Zod annotation
comments and the frontend's existing large chunk. Initial plain `python` was unavailable; Python 3
was used. `uv run` hit the restricted external cache; installed `.venv` tools completed backend
checks. Initial formatting/type/fixture mismatches were corrected and passing checks rerun;
failed intermediate runs are not counted as passes. No dependency was added or removed.

## Architecture, deployment and files

Keep the existing modular monolith, backend-owned leases/retries/PDF publication, local Canvas
JPEG85 capture, 480p/360p policy and secure dashboard approval. New focused extension helpers
separate chat, connection and preference behavior; shared frontend components handle layout and
action styling. No service, scheduler, new Chrome permission, migration or API response field
was introduced. Released-assignment read semantics are documented above.

Created: this report; `extension/src/chat.ts`, `chat.test.ts`, `connection.ts`,
`connection.test.ts`, `popup.test.ts`, `worker-preference.ts`, `worker-preference.test.ts`.
Modified: the source/tests listed under each issue; `extension/popup.html`, `src/popup.css`,
`src/worker.test.ts`; `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`,
`docs/OPERATIONS.md`. No source files were removed. Generated bundles, fixtures, database backups
and temporary evidence remain outside the commit scope.

Deployment preserved `.env`, existing volume, three channels, 26 videos, three original jobs,
one paired installation and 95 original JPEG/PDF files. A SQLite backup was taken before
recreation. Native extension reload preserved the existing authenticated pairing. Three separate
investigation jobs were added, yielding 11 committed JPEGs and two verified PDFs; originals were
not replaced. Final media total: 108. Docker fixture containers/network were stopped; the
separate fixture volume was retained. No factory reset or application-data cleanup ran.

## Safe checkpoint and pending work

- Native popup confirmed **Active workers 0 / Pool slots 0**, worker stopped. Backend confirms
  **zero queued/assigned/capturing/retrying jobs**. Production capacity and selected workers are one.
- The two investigation successes and final failed job remain in history. Committed screenshots,
  PDFs, database/volume/configuration and pairing remain. Temporary diagnostic timer was stopped
  and investigated playback paused. No temporary debugging code was added to project source.
- A retained investigation tab has missing ownership proof. Automatic cleanup refused it and
  preserved its ownership records. Review it explicitly before removal/recovery; never stamp a
  new marker merely to bypass this safeguard or close tabs by title. This may block the next
  worker start until the retained-tab situation is resolved.
- Next authorized continuation should isolate normal-window/group selection and document
  navigation/marker loss, then obtain a fresh background startup pass. Recheck repeated seeks,
  controlled buffering, independent screenshots/PDF accuracy and failure closure. Only then
  consider short two/four-worker regression checks. Full Chrome restart/minimized acceptance
  remains outside the evidence gathered here.
- Do not claim all seven issues accepted. No later development phase was started.


Chrome API behavior was checked against the official
[windows API reference](https://developer.chrome.com/docs/extensions/reference/api/windows).
It documents the service worker's last-active-window fallback and window-type filters. This
supports explicit normal-window selection; it is not independent proof of every observed fault.
