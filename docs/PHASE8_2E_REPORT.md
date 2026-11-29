# Phase 8.2E — Dashboard and PDF Library integration

Date: 2026-11-29 (Asia/Kolkata). Branch: `feature/chrome-extension-capture`.

**Status: implementation and automated verification delivered; live authorized YouTube/regular
Chrome capture acceptance remains pending. Phase 8.2E is not declared fully accepted.**
No commit, push, merge or Phase 8.2F work was performed. Existing uncommitted pairing and
extension preparation changes were preserved. The original Docker deployment on port 8080
was initially left unchanged while verification ran on `http://127.0.0.1:18083`.
**Deployment correction:** current code is now deployed on the original port **8080** using
its original volume/configuration and pairing. Temporary 18083 and 18082 stacks are stopped.
Use 8080 for both dashboard and extension. See `DEPLOYMENT_CONSOLIDATION_REPORT.md`.

## 1. Dashboard changes

Added server-derived discovered/eligible-unprocessed/queued/active/completed/attention/PDF/
connected-extension statistics and active-worker capacity. Completed-video statistics include
historical PDFs and avoid counting repeated completed captures of the same video twice.
Removed obsolete introductory/empty content when records exist. Sidebar and health UI remain.
Video summaries no longer show the obsolete legacy processing Pending counter.

## 2. Videos and Channels

Preserved metadata, discovery, channel/date/eligibility/search/sort/page controls and Channels
CRUD/CSV/activation behavior. Added eligible row/page selection, individual/selected queueing, metadata filtering and backend bulk queue creation, bulk pause/resume/cancel/retry and selected PDF ZIP downloads. Backend queue creation
still rejects exclusions, duplicate unfinished jobs and existing valid PDFs. Filtered queueing
uses bounded metadata pages and batches of at most 200 queue requests; the backend validates
each batch. Bulk controls resolve current selected jobs across pages rather than using stale
visible-row state. Failed PDF retries use saved screenshots, not a new capture.

Added compact Screenshots/PDF columns, server progress/timing details and icon-only original
video/capture/control/preview/download actions. Excluded videos remain muted, selectable only
when eligible, and have processing controls disabled. Historical PDF availability uses one
batched query. Cancelled captures can be queued again. Destructive cancellation uses the
existing confirmation dialog. No Channels redesign or acquisition/cropping settings added.

## 3. Processing Jobs and worker monitoring

Replaced the frontend legacy pipeline history page with capture search, status filters,
creation-order sorting and pagination. Preserved historical database records and read-only
history API contracts. Shared capture controls support pause, explicit resume, cancellation,
frame retry, screenshot preview, PDF retry/regeneration and PDF access.

Display configured unregistered slots and registered installation/worker identities, independent
idle/offline/error/assigned/capturing states, assigned title, current timestamp, received/expected
counts, heartbeat and error. Worker summaries batch assigned-job metadata; a failing worker
never changes another worker's status. Settings counts assigned/capturing workers, not idle
slots. Live job pages poll every 2 seconds; inactive pages every 15 seconds. Worker/status
polls are visibility-aware through existing TanStack Query defaults. No WebSocket added.

## 4. Screenshot viewer

Authenticated paginated metadata (20 timestamps in the GUI; server maximum 50) and native JPEG
routes support active/completed captures. Viewer shows chronological timestamps, native
width/height, previous/next, window-level arrow-key navigation, enlarged image and missing
positions. Only one full-resolution JPEG loads at a time. Missing timestamps can be retried;
image-load failures provide session/retry guidance and explicit reload. Excluded/cancelled
jobs cannot request recapture through the viewer. Explicit retry on a completed job is allowed
only when integrity verification finds missing/corrupt screenshots; normal completed-state
transitions remain unchanged.

## 5. Unified PDF Library

Existing `PdfRepository.list_library` now queries a SQL UNION ALL of historical PDF rows and
capture job metadata with common filtering/sorting/counts/pagination. No second permanent PDF
library, copying migration or rewrite of historical records is introduced. `capture_job_id`
distinguishes capture rows, including multiple PDFs for the same video. Orphan/direct capture
jobs remain listable with fallback metadata.

Existing preview modal and bounded on-disk ZIP service handle both sources. ZIP requests accept
historical `video_ids` plus `capture_job_ids`; capture previews use the existing job PDF route
with `preview=true`. Capture rows support regeneration from existing JPEGs and explicit PDF-only
deletion with confirmation. The library polls every 10 seconds, so completed captures appear
without manual refresh. Date/filename layout was tightened after screenshots showed clipped
actions at 1280px. Historical metadata/file references remain intact.

PDF generation writes a unique pending file, validates it and atomically publishes only while
its job remains generating. Cancellation signals stop generation and preserve any previously
published PDF. Cancelled work cannot later overwrite its status with Completed. Publication failures become
actionable Failed states while preserving the previous PDF and its duplicate-queue guard. Finished
executor references are released. Completion integrity failures now persist their missing-frame
diagnosis before returning HTTP 409 instead of rolling it back.

## 6. Settings and authentication

Reused the existing Connected Extensions sign-in/approval/rejection/revocation flow and shared
session query. Added expired-session/error handling and validated persistent capacity (1–4,
subject to server maximum) / interval (1–3600 seconds) controls. Saved interval changes affect
new jobs only. Capacity applies to new assignments; users start additional extension slots
when increasing capacity. No worker restart is required for the backend settings themselves.
Target/fallback quality, JPEG 85, muted playback and PDF concurrency 1 remain fixed defaults,
shown as explanatory text rather than fake editable settings. Production capacity stays 1
pending live four-tab verification.

The existing HttpOnly, same-site session cookie protects capture management and, with capture
enabled, library listing, previews, downloads, ZIPs and deletion. Cookie mutations require
`X-CSRF-Protection: 1`; shared clients supply it. Origin/Referer and cross-site fetch metadata
checks reject hostile requests. No administrator secret is placed in localStorage or built
JavaScript. Extension installation Bearer credentials remain independent and unchanged.
Administrator sessions are in memory and require sign-in after backend restart.

## 7. API, database and architecture

New authenticated additions under `/api/v1/capture`:

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/dashboard` | Backend statistics and capacity |
| GET | `/dashboard/jobs` | Search/status/page/creation order; repeated `video_ids` returns latest per video |
| GET | `/jobs/{id}/screenshots` | Bounded timestamp metadata including missing slots |
| GET | `/jobs/{id}/screenshots/{timestamp}` | Native private JPEG |
| DELETE | `/jobs/{id}/pdf` | PDF-only deletion; reject concurrent generation |
| GET / PUT | `/admin/settings` | Validated persistent capacity/interval |

Existing `/jobs`, controls, worker leases/generations, pairing and PDF service contracts remain.
The paginated dashboard addition avoids changing the existing list response contract. Worker
and job responses have additive dashboard metadata. `/videos` adds batched historical PDF
availability; library rows add capture identity/screenshot count/status. ZIP has an additive
capture-ID list. Cookie CSRF and conditional library authentication are documented changes.

Routine job/dashboard reads use committed metadata, not JPEG read/hash loops. Full integrity
checks remain at upload/retry/lease recovery/completion/PDF boundaries. SQL queries paginate
before payload parsing and batch page/job associations; no per-row dashboard lookup is added.

Capacity/interval persist in the existing `app_settings` table. No Phase 8.2E schema revision,
destructive migration or new dependency was needed. The existing historical orchestration
migration gained a defensive non-text JSON payload type guard to satisfy strict checking;
valid-row/schema behavior is unchanged. Existing pairing migration `f1a2b3c4d5e6` was already
uncommitted when this phase started and is preserved. Modular monolith and approved stack remain.

## 8. Files created, modified and removed

Created for this phase:

- `backend/app/api/capture_dashboard.py`
- `backend/app/domain/capture_dashboard.py`
- `backend/app/repositories/capture_dashboard.py`
- `backend/tests/test_capture_dashboard.py`
- `backend/scripts/seed_dashboard_verification.py` (explicit opt-in isolated test metadata)
- `frontend/src/services/capture.ts`
- `frontend/src/features/capture/capture-session.tsx`
- `frontend/src/features/capture/use-capture-session.ts`
- `frontend/src/features/capture/capture-controls.tsx`
- `frontend/src/features/capture/video-capture-toolbar.tsx`
- `frontend/src/features/capture/screenshot-viewer.tsx`
- `frontend/src/features/capture/screenshot-viewer.test.tsx`
- `frontend/src/features/settings/capture-settings-section.tsx`
- `frontend/e2e/capture-dashboard.spec.ts`
- `docs/PHASE8_2E_REPORT.md`

Modified for this phase:

- Backend: `api/capture.py`, `api/pdfs.py`, `api/videos.py`, `domain/capture.py`,
  `domain/pdfs.py`, `main.py`, `repositories/capture.py`, `repositories/pdfs.py`,
  `repositories/videos.py`, `services/capture.py`, `services/pdfs.py`;
  `migrations/versions/d9e2f3a4b5c6_capture_orchestration.py`;
  `tests/test_capture_security_and_pdf.py`.
- Frontend: Dashboard, Videos, Processing Jobs and PDF Library pages; PDF preview modal;
  Settings page and Connected Extensions section; `services/api.ts`, `services/pdfs.ts`,
  `services/videos.ts`; App/Videos/Jobs tests; `e2e/videos.spec.ts`, `playwright.config.ts`.
- Documentation: README, REQUIREMENTS, ARCHITECTURE, PLANS, CHANGELOG and this report.

Removed: `frontend/src/services/pipeline.ts` and
`frontend/src/components/shared/progress-indicator.tsx`. Superseded pipeline UI-only tests
were replaced with capture/worker/intervention coverage. Historical backend records/API remain.
No dependencies added or removed in this phase. Other pre-existing dirty files (including
extension preparation, pairing implementation/configuration and their tests/report) were
preserved and verified, not attributed to this phase as new work.

## 9. Actual automated verification

| Check | Actual result |
| --- | --- |
| Complete backend Pytest | **182 passed**, 28.02 seconds; 5 existing PyMuPDF/SWIG warnings |
| New dashboard regression file | **8 passed** within complete suite; earlier targeted run had 7 passed |
| Backend Ruff lint / formatting | Passed; **79 Python files** formatted |
| Backend strict mypy | Passed; **78 source files**; fixture script also checked separately |
| Complete frontend Vitest | **47 passed**, 11 files |
| Frontend ESLint / Prettier / strict TypeScript | Passed |
| Frontend production build | Passed; non-fatal >500kB chunk warning and dependency annotation warnings |
| Complete extension Vitest | **34 passed**, 5 files |
| Extension ESLint / Prettier / strict TypeScript / production builds | Passed |
| Local Playwright | **13 passed**, 9.6 seconds, isolated servers/data on 15174/18001 |
| Docker Playwright | **13 passed**, 13.5 seconds, against final isolated production hosting on 18083 |
| Local Alembic | Fresh upgrade to head and `alembic check` passed |
| Docker Alembic | Fresh startup upgrades and `alembic check` passed, no new upgrade operations |
| Docker Compose validation/build/start | Passed; final backend/frontend healthy |
| Administrator bundle scan | Configured token, if present, and isolated test token absent from production JS |
| `git diff --check` | Passed |

Regression coverage includes duplicate queue rejection, excluded selection, selected queueing, metadata filtering and backend bulk queue creation, progress and independent four-worker status, pause/resume/cancel, missing-frame retry,
explicit intervention resume, screenshot pagination/keyboard navigation, failed PDF retry,
regeneration cancellation, unified historical/capture listing/ZIPs, PDF access protection,
CSRF/session behavior, existing pairing/revocation tests and settings/schedule preservation.

Initial failures were fixed rather than hidden: expensive read-path integrity diagnosis rollback,
startup reads before migrations, an invalid test-only TypeScript option, duplicate E2E navigation
locators, old pipeline-only UI expectations and long-filename action clipping. Sandbox blocked
local test port binding and Docker socket access initially; reviewed escalation allowed the
requested isolated checks. No verification result is inferred from a previous report.

## 10. Live UI verification and screenshots

Regular installed Chrome was used through native UI to open the actual isolated Docker
Settings page, sign in, inspect capacity/interval controls and inspect four empty worker slots.
The installed extension popup was inspected: it remains connected to the original port 8080
backend with four idle slots. Its URL/installation token was not changed to pair the isolated
backend. That preserves the existing installation connection.

Playwright exercised the Docker production UI and real backend from queue selection through
pause/resume, GUI pairing approval, four registered workers, JPEG upload, authentication-required
intervention, explicit resume, missing-frame viewer, completion, generated PDF appearance,
inline preview, individual download and ZIP download. This uses clearly labeled **HTTP test
workers and generated local JPEG fixtures**, not real YouTube playback or extension captures.
Native dimensions were 854×480; this is test data and does not prove 480p stream selection.

All affected pages were screenshot-reviewed. Responsive checks cover 375px and desktop widths
1280/1440/1920; tables scroll within containers rather than overflowing the page. Loading,
empty, error, disabled and tooltip states are covered across unit/E2E checks; not every
combination was manually exercised in regular Chrome.

Docker screenshots are local ignored verification artifacts under
`storage/phase82e-verification/docker/`:

- [Dashboard](../storage/phase82e-verification/docker/dashboard.png)
- [Videos](../storage/phase82e-verification/docker/videos.png)
- [Processing Jobs](../storage/phase82e-verification/docker/jobs.png)
- [Native screenshot preview](../storage/phase82e-verification/docker/screenshot-preview.png)
- [Missing screenshot](../storage/phase82e-verification/docker/screenshots.png)
- [Unified PDF Library](../storage/phase82e-verification/docker/library.png)
- [Settings](../storage/phase82e-verification/docker/settings.png)
- [Channels](../storage/phase82e-verification/docker/channels.png)
- Mobile captures: `dashboard-mobile.png`, `videos-mobile.png`, `jobs-mobile.png`,
  `library-mobile.png`, `settings-mobile.png` in the same directory.

Original application volume/files were not migrated or removed by verification. The previous
isolated test stack was stopped with its volume retained; final project is
`ytlecture-phase82e-final`, using a separate new test volume. Seeded same-video historical PDF
regressions verify original metadata/file bytes remain and mixed ZIP contents are correct.
This does not claim a cryptographic inventory of all user media.

## 11. Acceptance status, limits and pending work

| Acceptance criterion | Status / evidence |
| --- | --- |
| Capture management through dashboard | Implemented; automated HTTP-worker flow passed |
| Individual and bulk queueing | Passed unit/API/E2E checks; duplicate/exclusion guards retained |
| Worker/job progress | Passed backend and four-worker UI regressions; native slots inspected |
| Pause/resume/cancel/retry | Passed; explicit intervention resume and PDF cancellation preservation covered |
| Screenshot preview | Passed active/native/missing/page/keyboard checks |
| Unified historical/capture PDFs | Passed, including same-video coexistence without historical rewrite |
| PDF previews/individual/bulk downloads | Passed real backend/browser downloads and mixed ZIP regression |
| Administrator session/CSRF/auth | Passed; no administrator secret in tested production assets |
| GUI settings | Passed backend persistence, validation, active schedule preservation and native UI inspection |
| Obsolete UI/client cleanup | Removed pipeline client/history UI and unused progress component |
| Existing data/PDF integrity | No user-media deletion or historical-row rewrite; seeded regressions passed |
| Applicable automated checks | Passed as listed above |
| Full live YouTube → regular Chrome extension → PDF flow | **Pending; not certified** |

Remaining acceptance work: run manual discovery with real authorized channel/API credentials;
queue authorized lectures in the actual dashboard; use a dedicated regular Chrome test
installation, approve its pairing, start four real tabs and verify mute/actual 480p selection,
background seeking/uploads, human intervention/missing-frame recovery and resulting lecture PDFs.
The installed original extension was inspected but not repointed/repaired/re-paired for this
isolated test. Live four-tab reliability, bandwidth savings and automatic quality selection are
not claimed. Production capacity remains 1 until that verification supports an increase.

The backend does not expose a Chrome tab handle or focus bridge, so the dashboard cannot focus
an existing worker tab directly. Source links and worker identity are available; resolve access
inside Chrome and resume explicitly. ETA is a backend estimate from elapsed queue/job time and
committed frames, not a playback benchmark. A live caller must supply its permitted backend
origin/connection as in the existing extension workflow.

Library download/preview routes now require administrator authentication when capture is enabled;
external clients need the session or administrator credential. Historical-only deployments with
capture disabled keep existing access behavior. A session restart requires sign-in again.
Vitest also emits a jsdom navigation warning for a download-anchor test; real browser
downloads passed in Playwright. Large frontend chunk and upstream PyMuPDF/Rollup warnings remain non-fatal; no unrelated
optimization was added. No Phase 8.2F optimization, scheduling or automatic cleanup is implemented.

Stop here for user acceptance and the outstanding live verification. No commit, push or merge.
