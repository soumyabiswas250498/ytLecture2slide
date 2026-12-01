# Phase 8.2D — safe checkpoint; acceptance incomplete

Checkpoint: 2026-11-29 (Asia/Kolkata), branch `feature/chrome-extension-capture`.
The user explicitly chose **checkpoint safely and stop** because of the remaining usage limit.
This checkpoint supersedes current-status statements in the earlier evidence below.
No commit, push, merge or Phase 8.2F work was performed.

## Implementation and architectural decisions

- Preserve the modular monolith and backend ownership of schedules, missing frames, leases,
  retries and completion. No dependencies, migrations or backend API changes were added.
- Native tab management is isolated in `WorkerTabs`. Group only proven owned tabs; avoid
  redundant regrouping and preserve the collapsed state when adding tabs to an existing group.
- Recovery retains ownership records while checking session markers. If matching lecture tabs
  exist but ownership cannot be proved, startup fails with an actionable message and preserves
  those records/tabs instead of creating replacements. Regression tests cover inaccessible and
  missing markers. Fully automatic recovery after actual Chrome restart remains unaccepted.
- Consume the validated preparation snapshot for the first matching backend timestamp, avoiding
  a redundant paused seek. A queued stale decoded callback is rejected while waiting for valid
  proof within the original deadline. Playing/nonfinite frames fail immediately. No independent
  retry scheduler or keep-alive mechanism was introduced.
- The temporary muted-playback presentation experiment was removed before building/reloading;
  the final implementation still requires paused decoded-frame proof. Background reliability
  remains unresolved. Completion acknowledgment still controls automatic owned-tab closure.

## Live evidence and limits

Four workers started together in one native group without stealing focus. In the recovery
workload, jjs completed 45 frames/PDF pages and 3jq completed 31, with automatic tab closure.
The other two lectures encountered stale-frame, render-timeout and preparation failures.
Foreground activation was needed; this does not certify unattended background operation.

Controlled recovery snapshots in ignored `storage/phase82d-lifecycle/` show:

- Actual Chrome restart preserved all 196 existing frame records, but the intermediate recovery
  logic created a replacement group when ownership proof was lost. The later fail-safe guard
  is regression-tested; another full Chrome restart was not run after that correction.
- Backend restart and container recreation each preserved all 204 existing frame records and
  resumed the assigned job (generations 8 and 9 respectively). The data volume was retained.
- Active cancellation persisted and did not resume through later polling/retry.
- Actual unexpected worker-tab closure preserved 75 committed frames and reported missing-frame
  requeueing, with reassignment at generation 13. A prior middle-click only selected a tab and
  is not counted as closure evidence.
- Collapse survived retry. A minimized interval made no confirmed progress before Chrome was
  restored; later progress cannot be attributed to minimized execution. Minimized acceptance
  and exact pixels remain unverified.

The earlier independent corrected jjs recapture and foreground reference each have 45 valid
PDF pages, with exact decoded-pixel agreement at all 19 suspicious timestamps. Those complete
runs predate the final small callback/group/recovery refinements; they are not evidence of a
new complete recapture under the final build. At checkpoint, all **255 original files**
(251 JPEGs and four PDFs) still match the preserved original hash manifest exactly.

## Bounded 1/2/4-worker observations — not completed benchmarks

Each observation used four fresh jobs with the same 251-position schedule, native 480p,
JPEG 85 and PDF concurrency 1. Backend capacity and extension worker count matched the row.
The user shared the Chrome profile during these observations, and manual foreground activations
were needed. Jobs were cancelled at the bounded observation cutoff, preserving partial images.
No lectures or PDFs completed in any row; these results cannot establish full-workload speedup.

| Workers | Observed seconds | Frames / 251 | Missing | Mean seek ms | Mean capture ms | JPEG payload bytes | Accepted failure reports | Foreground activations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 126.42 | 17 | 234 | 447.18 | 27.66 | 1,669,943 | 3 | 1 |
| 2 | 120.34 | 15 | 236 | 136.95 | 30.38 | 1,432,716 | 6 | 2 |
| 4 | 120.72 | 7 | 244 | 131.93 | 26.41 | 741,251 | 8 | 4 |

All observed images were 854×480. Seek/capture means describe only committed frame payloads;
accepted failure reports are log counts, not a complete retry history. Upload latency, CPU,
RAM and total network traffic were not measured. JPEG bytes are not wire traffic. No deliberate
fault injection was performed within these windows. Exact job IDs and aggregate evidence are
in `benchmark-summary.json`, `benchmark-{1,2,4}-final.json` and corresponding observation-end
snapshots in the ignored evidence directory.

## Validation and files

Final checkpoint execution: **81 extension tests passed in eight files**; ESLint, TypeScript,
Prettier and the port-8080 production build passed. Vite reported existing nonfatal Zod comment
annotation warnings. `git diff --check` passed.

Earlier checks on unchanged backend/frontend application source: backend **186 passed**
(five SWIG warnings), Ruff lint/format and mypy passed; frontend **49 passed**, ESLint,
Prettier, types and build passed; Playwright **13 local + 13 Docker passed**. Fresh Alembic
upgrade/check, current Docker migration-head check and Compose validation passed. These broad
checks were not repeated at checkpoint. Existing frontend chunk/jsdom warnings remain.

Created: `extension/src/worker-tabs.ts`, `worker-tabs.test.ts`, `worker-lifecycle.test.ts`.
Modified: `extension/src/content.ts`, `decoded-frame.ts`, `decoded-frame.test.ts`, `worker.ts`,
`worker.test.ts`, `extension/vite.config.ts`, `README.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`,
`PLANS.md`, `CHANGELOG.md` and this report. Generated evidence/build files remain uncommitted.
No dependency additions; existing Chrome APIs provide the tab lifecycle integration.

## Checkpoint state, acceptance and pending work

- Workers stopped through the popup; dashboard concurrency saved and verified as **1**.
  Read-only backend verification found **zero queued or active jobs** (11 completed,
  21 cancelled, four failed). Existing dashboard/backend remain on port 8080.
- Originals, successful recaptures, partial frames, PDFs, paired extension credentials and
  Docker volumes are retained. Cancelled test tabs and an orphan restart group remain for
  review; they were not deleted. A previous automatic approval rejection disallowed synced
  group deletion across devices; no bypass or further cleanup attempt was made.
- Lifecycle implementation and automated regression criteria pass. Corrected recapture/reference
  evidence passes within the chronology above. Full live background/minimized/MV3/browser
  restart acceptance and completed equivalent 1/2/4 benchmarks **do not pass yet**.
- Resume only when requested: investigate paused background rendering and startup failures,
  then verify the final build on controlled live recovery and complete equivalent workloads.
  Controlled network/upload/PDF interruption and resource measurements remain pending.
  Review retained test tabs/groups with the user before cleanup. Keep default capacity 1.

The assigned phase is **incomplete and stopped at the user's request**. No next phase is authorized.

---

# Earlier lifecycle evidence (historical; checkpoint above takes precedence)

# Phase 8.2D worker lifecycle follow-up — acceptance incomplete

Date: 2026-11-29 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

**Current status: lifecycle implementation and automated checks pass; corrected lecture and
independent foreground comparison pass. Full live acceptance remains incomplete.**
This section supersedes the current-status claims in the historical evidence below. The user
has manually verified automatic muting, actual 480p selection and four simultaneous captures;
these features were preserved, not reimplemented. No Phase 8.2F work, commit, push or merge.

## Worker lifecycle and architectural decisions

- `WorkerTabs` owns extension-created capture tabs independently of pool slots. It serializes
  creation/grouping, maintains one native blue `Lecture Capture` group among proven owned tabs,
  and reuses that group for subsequent assignments. It never activates tabs or changes
  `collapsed`. Chrome naturally removes a group when its last tab closes. An empty pool does
  not open a placeholder tab solely to create a group.
- A persistent record associates job/video IDs with a random tab-session marker. The marker
  lives in the YouTube tab's sessionStorage; no screenshots, credentials or timestamp queues
  are stored there. Recovery reads matching markers with the existing scripting permission,
  rediscovers current tab/group IDs and does not adopt tabs solely by title or remembered ID.
  Missing proof leaves a tab untouched. A user group containing unrelated tabs is not adopted.
- An intermediate implementation used a URL query marker. Live YouTube canonicalization
  removed it and exposed duplicate groups during retry. That approach was removed; regression
  coverage now checks canonical URLs and recovery through tab-session proof.
- Preparation now pauses and performs the existing decoded-frame-validated seek after quality
  verification. A job with no committed frames initializes at zero; a resumed job initializes
  directly at its first backend-provided missing timestamp. Uploads still follow backend
  instructions exclusively; resolution recovery seeks the current timestamp instead of zero.
- Only a successful backend completion response authorizes automatic closure. The worker
  detaches the slot before removal, preventing an intentional onRemoved event from reporting
  failure. It claims subsequent work without waiting for PDF generation. Cleanup also handles
  an acknowledged job recovered with no missing frames, without opening a new player tab.
- Paused, failed and intervention-required tabs remain accessible. Layout restoration runs
  before release, and retained tabs regain automatic discardability. Job-based cleanup also
  covers a tab whose opening/preparation failed before the slot acquired its tab ID.
- A persisted closing flag allows recovery to finish an interrupted acknowledged closure.
  A saved running pool restarts when the service worker is next awakened; the backend reclaims
  leases and supplies missing frames. Start is serialized and waits for prior stopped loops.
  No alarms, offscreen document, IndexedDB queue or additional keep-alive mechanism was added.
- Native API reference: [Chrome tab groups](https://developer.chrome.com/docs/extensions/reference/api/tabGroups).
  Added only `tabGroups`; removed unused `activeTab`. Existing `tabs`, `scripting`, `storage`
  and host permissions remain. No dependency, backend API contract, schema or architecture change.

## Live recapture, initial timestamp and automatic closure

The authenticated existing dashboard at **http://127.0.0.1:8080** created separate recapture
`5a8e80da-a698-4811-a80e-9456f897bb8a` through the original job row. The saved explicit
45-timestamp schedule is exactly `0, 60, ..., 2640`; duration 2689s, Chrome duration 2688.341s.
All 45 screenshots committed at native **854×480**, and a new 45-page PDF completed.
Timestamp zero metadata reports `actual_time=0.0`, seek 14ms, capture 26.5ms, JPEG 130,144 bytes.
The run included a preparation failure, foreground activation, Stop workers and extension
reload while work was interrupted. Saved frames were retained and missing frames completed.
This mixed intervention run is **not a performance benchmark or a controlled restart test**.

A second separate job, `b2360483-2035-4de8-9663-98ea6f3112c0`, was queued through the dashboard
for independent foreground comparison. The worker tab was brought to the foreground before
all suspicious timestamps, with the popup closed. It captured all 45 positions and generated
another valid 45-page PDF. Completion was followed by automatic worker-tab closure and the
new empty group's disappearance. The pool claimed this second job automatically after the
first, demonstrating reassignment across video assignments (both used the authorized jjs lecture).
Original unrelated tabs remained present.

At all **19 exact scheduled timestamps from 1560 through 2640s**, corrected JPEG decoded pixels
match the independent foreground-reference decoded pixels **exactly**. All five comparison
contact sheets were visually inspected: lecture content advances through questions 11–25;
1920s correctly shows question 15 about biofuel and 2640s question 25 about phantom load.
No image deduplication or original replacement was performed.

| SHA-256 distribution | Original | Corrected | Foreground reference |
| --- | ---: | ---: | ---: |
| JPEGs | 45 | 45 | 45 |
| Distinct hashes | 27 | 45 | 45 |
| Hashes occurring once | 26 | 45 | 45 |
| Hashes occurring 19 times | 1 | 0 | 0 |
| Suspicious timestamps matching reference pixels | Not accepted | 19/19 | Reference |

The original repeated hash is
`301f5543291b0e83c7f3efe81c02c1e6658ce0b3bb884bf5a3bfd6c6748bf109`, at
1560, 1620, 1680, 1740, 1800, 1860, 1920, 1980, 2040, 2100, 2160, 2220, 2280,
2340, 2400, 2460, 2520, 2580 and 2640s. Legitimate static content remains permitted.
Full hash-to-timestamp manifests, comparisons and copied artifacts are in ignored local
`storage/phase82d-lifecycle/`; `hash-pdf-audit.json` records all three complete distributions.

Both new PDFs open with 45 chronological pages. Every page embeds exactly one image whose raw
PDF stream matches the scheduled source JPEG byte-for-byte, and every timestamp label matches.
Corrected pages 1, 27, 33 and 45 were rendered; pages 33/45 and every suspect comparison were
visually inspected. No structural/label/image-byte errors. A separate read-only Docker hash
check matched all **251 original JPEGs plus four original PDFs (255/255)** to earlier preserved
local copies. Existing source media and credentials were not changed.

## Grouping, background accuracy and current browser blocker

Native Chrome showed the blue named group and inactive worker tabs while the dashboard retained
focus. The URL-marker defect in the first intermediate build created three duplicate test groups.
Those groups were left intact after Chrome warned that deleting the last tab would delete the
synced group from all signed-in devices. **Automatic approval review rejected that cross-device
cleanup**, and its dialog was cancelled. Explicit approval was requested; no bypass was attempted.
Those three groups cannot be silently classified as unrelated user tabs or claimed as cleaned up.

The session-marker implementation completed and closed two recapture tabs. Final code additionally
consolidates cleanup and avoids adopting a mixed user group; these final refinements pass regression
checks but still need extension reload and live verification. A group without provable session
ownership is deliberately preserved, including old intermediate-build tabs. Browser restart
recovery depends on Chrome retaining the tab sessionStorage; without it, recovery fails safely
and requires manual review. A crash before initial marker installation can likewise leave a tab
that must be reviewed. Clearing site session data is not an ownership-recovery workaround.

Unattended new background YouTube tabs repeatedly failed player initialization with
`Lecture video player is not ready`. Foreground activation allowed successful decoded-frame
captures; it is not proof of unattended background reliability. No decoded-frame validation was
weakened. Measured callback timeout frequency is unavailable: the failed benchmark was blocked
primarily before player/decoded-frame readiness. Collapsed-group, minimized-Chrome, buffering
and active MV3 restart behavior are not accepted by this session.

Later native Chrome control returned `cgWindowNotFound` for both the existing app and rebinding.
Inventory still reports Chrome running; browser access host also reports unavailable. Rebinding
and attempting a usable window did not restore control. The reason (minimized/hidden/session
availability or another cause) is unconfirmed. A visible regular Chrome window was requested.

## Parallel benchmark and production recommendation

Dashboard-created equivalent workload was verified before starting: KJ 4834s/81 positions,
Y0 5606s/94, jjs 2689s/45 and 3jq 1826s/31, total **251**, all explicit 60s schedules.
Settings: muted, requested actual 480p, JPEG 85, PDF concurrency 1, backend capacity 1 and
one selected extension worker. No deliberate failure injection occurred in the benchmark.
The one-worker attempt never reached a committed screenshot. Polling observed **234.04s**
from first active assignment until all four jobs were paused. Two jobs each reached generation
3; five startup failures were persisted (KJ 3, Y0 2), and the other two remained queued.
Paused only these four jobs after Chrome control became unavailable; all evidence is retained.

| Metric | 1 worker attempt | 2 workers | 4 workers |
| --- | --- | --- | --- |
| Lectures completed | 0/4 | Not run | Not run |
| Screenshots captured | 0/251 | Not run | Not run |
| Valid new benchmark PDFs | 0 | Not run | Not run |
| Total successful capture duration | Unavailable; incomplete | Unavailable | Unavailable |
| Observed active window | 234.04s; failed attempt | Unavailable | Unavailable |
| Screenshots per second | 0 in observation; no completion throughput | Unavailable | Unavailable |
| Average seek latency | Unavailable | Unavailable | Unavailable |
| Average capture latency | Unavailable | Unavailable | Unavailable |
| Average upload latency | Unavailable | Unavailable | Unavailable |
| Average CPU utilization | Unavailable | Unavailable | Unavailable |
| Peak RAM usage | Unavailable | Unavailable | Unavailable |
| YouTube network traffic | Unavailable | Unavailable | Unavailable |
| Screenshot upload traffic | No successful screenshot payloads; wire bytes unmeasured | Unavailable | Unavailable |
| Retry count | 5 startup failures; 6 assignments across 2 jobs | Unavailable | Unavailable |
| Failed timestamps | No committed timestamps; initialization failed | Unavailable | Unavailable |
| Human interventions | 1 operator pause at end; browser-window loss unconfirmed | Unavailable | Unavailable |
| Speedup relative to one worker | Unavailable; no completed baseline | Unavailable | Unavailable |

Retain default capacity **1**, GUI range 1–4 and existing backend enforcement. The user's earlier
four-worker success is recorded, but this session cannot certify sustained unattended accuracy,
resources or an optimal production capacity. Even the retained capacity is conservative, not
a certification of unattended background readiness. A successful foreground count alone is
not used to recommend four. Do not substitute recapture or HTTP-fixture timings for benchmarks.

## Live failure/restart acceptance

Automated coverage retains missing/corrupt-frame recovery, expired-lease rejection, idempotent
uploads, cancellation and interrupted PDF/backend recreation recovery. New extension coverage
includes unexpected versus intentional closure, persisted pool recovery, no-recapture completion,
intervention preservation and next assignment. Actual live observations include Stop workers,
reload during interrupted work and subsequent missing-frame completion, but do not isolate all
failure variables. Unexpected tab closure, temporary network loss, interrupted upload, active
extension reload, controlled Chrome restart, Docker restart/recreation during capture, active
cancellation and interrupted PDF generation remain **controlled live tests not performed**.
No false claim that automated fixtures satisfy this matrix. Docker production containers were
not restarted in this session; existing authenticated dashboard access was preserved.

## Actual automated verification and cleanup

| Check | Actual result |
| --- | --- |
| Complete backend Pytest | 186 passed; 5 existing PyMuPDF/SWIG warnings; 28.69s |
| Ruff lint / format | Passed; 79 Python files |
| Strict mypy | Passed; 78 source files |
| Complete extension Vitest | 75 passed; 8 test files |
| Extension ESLint / Prettier / strict TypeScript / production build | Passed; built for backend origin 8080 |
| Complete frontend Vitest | 49 passed; 11 files |
| Frontend ESLint / Prettier / strict TypeScript / production build | Passed |
| Local Playwright, standard configured ports | 13 passed; 6.8s |
| Docker Playwright, isolated port 18084 | 13 passed; 14.2s |
| Fresh local Alembic upgrade/check | Passed; no new upgrade operations |
| Existing Docker Alembic current/check | Head f1a2b3c4d5e6; no new upgrade operations |
| Docker Compose validation | Passed; original deployment healthy |
| Isolated Docker image build and healthy startup | Passed; temporary containers stopped; volumes retained |
| Original artifact integrity | 255/255 SHA-256 unchanged |

Initial local E2E bind failed inside the sandbox; the authorized rerun could bind. An alternate
18085/18086-port run passed 12/13 but failed worker registration in the fixture flow; the standard
local configuration and fresh isolated Docker configuration both passed all 13. No test assertion
was weakened. Intermediate cleanup introduced unused test variables and one missing test-local
variable, corrected before the final passing suite/type checks. Existing non-fatal Zod build
annotations, frontend >500kB chunk and jsdom navigation message remain.

Removed generic cross-lecture worker-tab reuse, URL-based ownership markers, unused activeTab
permission, duplicate removal bookkeeping and redundant completion-cleanup paths. No dependencies
added/removed; no backend source files changed and no migration required. No generated media,
debug scripts, databases or secrets are tracked.

Created: `extension/src/worker-tabs.ts`, `extension/src/worker-tabs.test.ts`,
`extension/src/worker-lifecycle.test.ts`.
Modified: `extension/src/worker.ts`, `extension/src/content.ts`,
`extension/src/worker.test.ts`, `extension/src/decoded-frame.test.ts`, `extension/vite.config.ts`,
README, REQUIREMENTS, ARCHITECTURE, PLANS, CHANGELOG and this report. No tracked files removed.
Ignored evidence includes PDF renders, original hashes, both fresh capture directories and the
one-worker observation. Temporary regression Docker volume remains; original deployment stays 8080.

## Acceptance status and pending work

- Passed automatically: native single-group creation/reuse/concurrent serialization, ownership
  protection, canonical-URL/session-marker recovery, initial reset, resume-only-missing behavior,
  completion acknowledgment gating, intentional/unexpected closure, preserved intervention tabs,
  next assignment, decoded-frame rejection and backend recovery invariants.
- Passed live: new 45-frame jjs recapture, timestamp-zero metadata, independent foreground
  comparison at all 19 suspect positions, two 45-page PDFs, new worker tab/empty-group closure,
  automatic next assignment, original 255-file integrity and preserved pairing.
- Partial: blue grouping and inactive opens observed, but three intermediate-build duplicate
  groups remain pending explicit synced-group cleanup approval. Final cleanup refinements need
  live reload. The interrupted first recapture proves persistence but is not the controlled
  recovery matrix.
- Not accepted: reliable unattended new-background startup; collapsed/minimized/buffering/MV3
  matrix; four parallel accurate captures under the latest lifecycle; all controlled live
  failure cases; completed equivalent 1/2/4 benchmarks; resource-based production concurrency.

Four benchmark jobs remain paused with no committed images. Resume only when continuing live
verification. Restore visible regular Chrome, reload the final extension build without clearing
its pairing, resolve ownership of the three intermediate groups with approval, then complete
background readiness investigation and the remaining matrix/benchmarks. **Phase 8.2D is not
complete; do not proceed to Phase 8.2F or request acceptance as if every criterion passed.**

---

# Historical stabilization evidence (before worker lifecycle follow-up)

# Phase 8.2D stabilization — live acceptance remains open

Date: 2026-11-29 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

**Status: defects fixed and automated checks executed; live acceptance NOT complete.**
This report supersedes optimistic acceptance wording in the historical Phase 8.2D report.
HTTP fixtures and structural PDF checks do not establish correct YouTube playback.
No commit, push, merge, Phase 8.2F work, credential replacement or source-media deletion.

## Implementation and architecture

- Startup failures previously returned jobs directly to `queued`, without a budget or delay.
  Backend now persists `startup_failure_count` and `startup_next_retry_at` in the existing
  capture-job JSON payload. Claim skips delayed jobs and can claim another eligible lecture.
  `CAPTURE_MAX_RETRIES` bounds automatic retries; delays use the same bounded exponential
  calculation as timestamp failures. Explicit resume/failed-frame recovery resets startup
  budget. No schema migration, external scheduler or new dependency is necessary.
- Removed extension's two-attempt preparation wrapper and three-attempt quality loop.
  Each assignment performs one preparation attempt and reports failure to the backend.
  Player readiness polling and backend instruction polling are waits, not additional retry
  schedulers. Authentication/security errors require intervention; unavailable video fails.
  Temporary quality-transition/menu failures use bounded buffering retry policy.
- Removed background `seeked`/30ms/readiness shortcut and foreground animation-frame waits.
  Independent `decoded-frame.ts` requires `requestVideoFrameCallback` media-time evidence
  for every seek, including when `currentTime` already equals the requested timestamp.
  Wrong/nonfinite media time, active seek/playback and unavailable frame data reject capture.
  Missing callbacks time out after 30s. **This fails safely when background rendering is
  suspended; reliable background/minimized throughput remains unverified.** Identical image
  hashes at different timestamps remain allowed; no deduplication was introduced.
- Videos offers confirmed `Recapture selected`; terminal job rows offer confirmed
  `Recapture lecture`, including jobs without a discovered-video row. Both use existing
  `/capture/jobs` regeneration support to create separate jobs. Job-row recapture preserves
  its original explicit timestamp schedule. Originals remain available in their original jobs.
- Existing modular monolith, native Canvas JPEG 85, direct uploads, leases, PDF executor,
  pairing, API ownership and Chrome permissions remain. No dependencies added or removed.

## Automatic preparation and resolution

Existing preparation opens a watch page, waits for initialization, mutes the video, uses
normal settings-menu controls to select manual 480p (360p fallback), verifies decoded height,
waits for seek readiness, then pauses. Workers reprepare on decoded-height drift and validate
native screenshot height before upload. No upscaling or 1080p-downscale substitution added.
Unit coverage validates selection/fallback and invalid decoded heights. Full live foreground,
background, initial 720p/1080p and genuine 360p-only fallback cases remain pending.

## Original four-lecture artifacts and schedule checks

Read-only inspection of the original Docker volume found these completed jobs. They predate
this stabilization session and are **not new acceptance or benchmark runs**.

| Video | Job | Chrome-reported duration (s) | Schedule/committed/PDF pages | JPEG bytes | Unique SHA-256 |
| --- | --- | ---: | --- | ---: | ---: |
| KJ0OdCpIcZ4 | f8d1841c-b175-408d-95ce-49dcb904d339 | 4833.021 | 81 / 81 / 81 | 8,945,096 | 81 |
| Y0WVP4xzAR0 | 813bdcd9-1836-43d5-9579-fa292fbc0252 | 5606.021 | 94 / 94 / 94 | 7,935,465 | 94 |
| jjsNByVZHlo | d3ed56bd-689e-4c8c-9f4f-f5712131f691 | 2688.341 | 45 / 45 / 45 | 4,482,763 | 27 |
| 3jqcXCkRUDI | 24187359-ad1e-48ff-9627-171bdc87f47d | 1825.361 | 31 / 31 / 31 | 2,455,854 | 31 |

Reported durations come from saved Chrome upload metadata, not a new live duration survey.
All give the requested 60-second schedules, total 251. Stored job metadata rounds some
lengths to 4834/2689/1826s without changing these schedules. Original KJ frames include both
1280×720 and 854×480; the other three contain 854×480. These runs therefore cannot serve as
an equivalent-quality one/two/four-worker comparison.

## Suspected stale-frame investigation

Original jjs JPEGs have one identical SHA-256 at **1560, 1620, 1680, 1740, 1800, 1860,
1920, 1980, 2040, 2100, 2160, 2220, 2280, 2340, 2400, 2460, 2520, 2580 and 2640s**.
Every JPEG in that group is byte-identical, including the teacher, and shows question 11
about tidal barrages. Saved 1920s and 2640s images were visually inspected.

Regular installed Chrome opened the same authorized source at URL `t=1920s`; the player
initially reported 32:00/44:48, muted. It was paused at 32:06 for visual inspection and showed
question 15 about biofuel cultivation. This is strong live evidence of incorrect imagery
within the suspect sequence; **an exact same-timestamp foreground JPEG comparison for every
1920–2640s position is still outstanding**. No claim that every repeated image is invalid.

Root defect found in code: background seeks accepted `seeked`, readiness and Canvas readback
without decoded media-time proof. New validation rejects that evidence gap. Automated tests
prove rejection; post-fix live rejection/retry and corrected JPEGs remain to be verified.
All original images/PDFs remain untouched; copies under ignored
`storage/phase82d-stabilization/original-*` preserve inspection evidence. No recapture of those
files or automatic hash-based replacement/deletion was performed.

## PDF validation

All four original PDFs opened successfully. Every expected chronological page contains one
image whose raw PDF stream exactly matches its source JPEG; all JPEG SHA-256 values match
saved frame records, and every timestamp label matches its scheduled page. All 251 source
JPEGs remain present. Zero structural/label/byte-preservation errors found.

Representative middle pages from each lecture were rendered with PyMuPDF and inspected;
Poppler independently rendered jjs page 33. English/Bengali text and timestamp/page labels
are readable in these samples. Original jjs pages visibly preserve the stale sequence, so
**that PDF fails frame-accuracy acceptance despite passing structural validation**.
Correct source identity is supported by visible lecture/channel branding in inspected samples;
full per-frame source accuracy for the other lectures remains unverified. No new live lecture
PDF was generated during this session. Automated E2E verifies unified-library preview,
individual download, ZIP and non-destructive new-job recapture using isolated fixtures.

## Retry and recovery verification

Regression coverage checks startup backoff, budget exhaustion, another job claiming while
one waits, persistence across service recreation, explicit resume reset, and no automatic
retry for authentication/security/unavailable-video failures. Existing tests cover timestamp
budgets, missing/corrupt-frame recovery, idempotent uploads, expired leases, cancellation,
independent workers, interrupted PDF generation and backend recreation.

Actual original Docker containers were recreated for deployment, retaining their volume.
Final deployment is healthy at port 8080; isolated port 18084 test containers are stopped
after verification, with all test volumes retained.
This is deployment persistence evidence, **not an active real-Chrome failure experiment**.
Closing a live worker tab, interrupting one upload, temporary network disconnection, Chrome
restart, extension reload during an active assignment, backend restart/recreation during
capture, cancellation and PDF interruption still require controlled live tests. The existing
extension was reloaded while idle; credentials were not cleared. Popup-closed/background,
minimized Chrome, temporary buffering and MV3 suspension recovery remain unverified.

## Performance and resource evaluation

No new live benchmark was completed. Earlier HTTP upload-only timings in PHASE8_2D_REPORT
are excluded from YouTube throughput/speedup claims. Historical screenshot payload bytes
above are stored JPEG sizes, not measured network traffic (HTTP/TLS overhead excluded).

| Metric | 1 worker | 2 workers | 4 workers |
| --- | --- | --- | --- |
| Lectures completed in new benchmark | Not run | Not run | Not run |
| Expected screenshots per workload | 251 | 251 | 251 |
| Committed screenshots / valid PDFs | Unavailable | Unavailable | Unavailable |
| Capture duration / duration including PDFs | Unavailable | Unavailable | Unavailable |
| Screenshots per second / speedup | Unavailable | Unavailable | Unavailable |
| Mean/p95 seek latency | Unavailable | Unavailable | Unavailable |
| Mean capture latency | Unavailable | Unavailable | Unavailable |
| Mean/p95 upload latency | Unavailable | Unavailable | Unavailable |
| Average CPU / peak RAM | Unavailable | Unavailable | Unavailable |
| Actual YouTube network consumption | Unavailable | Unavailable | Unavailable |
| Screenshot upload network traffic | Unavailable | Unavailable | Unavailable |
| Retry count / failed timestamps | Unavailable | Unavailable | Unavailable |
| Human interventions | Unavailable | Unavailable | Unavailable |

Production capacity remains **1**, configurable 1–4. Read-only deployment check confirms
no saved GUI override and zero active/queued live jobs. Do not raise default to four until
correct background captures and sustained resource use are measured. Even capacity one
requires post-fix live acceptance; this is a conservative retained setting, not certification.

## Cleanup and extension test-count audit

Removed duplicated extension preparation/quality retries and unsafe compositor-readiness
fallbacks. Added one focused decoded-frame module; shared backend retry-delay calculation.
No retired technology, IndexedDB screenshot storage, keep-alive mechanism, browser flag,
permission, dependency or debug endpoint was added.

The tracked resolution test file had 11 parameterized cases (3 accepted + 8 rejected);
pre-session replacement had 3 broader tests, an eight-test runner-count reduction. Several
old invalid heights no longer had explicit coverage, so parameterized invalid-height cases
were restored under the current exact-target policy. The pairing report's **42** is a
frontend count; its extension count is **41**, while another report records 40. Reports alone
cannot establish an exact historical 42-extension baseline. Current extension suite: 57 tests,
including decoded-frame, security classification and restored resolution regressions.

## Actual automated checks

| Check | Actual result |
| --- | --- |
| Complete backend Pytest | 186 passed; 5 existing PyMuPDF/SWIG warnings |
| Ruff lint / formatting | Passed; 79 Python files |
| Strict mypy | Passed; 78 source files |
| Complete extension Vitest | 57 passed, 6 files |
| Extension ESLint / Prettier / strict TypeScript / production build | Passed |
| Complete frontend Vitest | 49 passed, 11 files |
| Frontend ESLint / Prettier / strict TypeScript / production build | Passed |
| Local Playwright | 13 passed, 17.3s, including final recapture E2E assertion |
| Docker Playwright, isolated port 18084 | 13 passed, 13.7s, including final recapture E2E assertion |
| Local fresh Alembic upgrade/check | Head f1a2b3c4d5e6; no new upgrade operations |
| Original Docker Alembic current/check | Head f1a2b3c4d5e6; no new upgrade operations |
| Docker Compose validation / build / healthy startup | Passed; final original and isolated containers healthy |

Non-fatal build warnings: existing Zod annotation notices and >500kB frontend chunk.
Frontend tests also log existing jsdom navigation-not-implemented message without test failure.
Initial unused import, ESLint `prefer-const`, outdated temporary-quality classification test
expectation and shared-delay mypy return inference were corrected before final passing checks.

## Files created and modified in this session

Created: `extension/src/decoded-frame.ts`, `extension/src/decoded-frame.test.ts`, this report.
Modified backend: `app/domain/capture.py`, `app/services/capture.py`,
`app/services/capture_recovery.py`, `tests/test_capture_orchestration.py`.
Modified extension: `src/content.ts`, `src/worker.ts`, `src/worker.test.ts`,
`src/resolution.test.ts`.
Modified frontend: `src/services/capture.ts`, `src/features/capture/capture-controls.tsx`,
`src/features/capture/video-capture-toolbar.tsx`,
`src/features/jobs/processing-jobs-page.test.tsx`,
`src/features/videos/videos-page.test.tsx`, `e2e/capture-dashboard.spec.ts`.
Documentation: README, REQUIREMENTS, ARCHITECTURE, PLANS, CHANGELOG.
Other extensive pre-existing working-tree changes were preserved, not attributed to this session.
Ignored builds, copied media and verification logs are not Git deliverables.

## Acceptance status and remaining work

- Implemented/automatically verified: backend bounded startup and timestamp failure policies,
  preserved recovery/idempotence/security tests, decoded-frame rejection, unchanged JPEG/native
  sizing rules, separate-job recapture, builds/lint/types/schema and isolated dashboard E2E.
- Partially verified: source durations from original Chrome metadata, original PDF structural
  integrity/readability, stale-sequence diagnosis, idle extension reload and Docker deployment.
- Not accepted: live automatic quality/muting on four workers; complete corrected captures;
  exact same-timestamp fresh comparison; reliable background/minimized/MV3 operation;
  active failure/restart scenarios; three equivalent live benchmarks; CPU/RAM/traffic evaluation;
  post-fix source-accurate PDFs/library downloads; verified production concurrency.

The browser access host is unavailable, but native regular-Chrome control works. After Docker
redeployment the dashboard's in-memory administrator session expired as documented. Settings
shows the administrator sign-in form. Private sign-in was requested from the user; no secret
was printed, changed or embedded in a browser URL. Live queue/settings work awaits that session.
Resume at http://127.0.0.1:8080/settings, retain the existing paired extension, then queue
separate jobs through Processing Jobs/Videos. Do not delete original suspect evidence.
