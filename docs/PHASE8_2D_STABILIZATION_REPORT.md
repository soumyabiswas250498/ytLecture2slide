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
