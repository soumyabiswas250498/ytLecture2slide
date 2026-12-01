# Phase 8.2F completion report — 2026-11-30

Implemented on `feature/chrome-extension-capture`, against initial HEAD `2e3fc5f`.
Coding and automated verification are complete within the limitations below. No commit, push
or merge was performed. No native Chrome control, live YouTube experiments, authentication,
foreground/background tests or live capacity/bandwidth measurements were performed.
**Phase 8.2D is not fully accepted; production readiness is not established.**

## Implementation and architecture

The modular monolith, existing stack and local Canvas/JPEG/PyMuPDF acquisition path remain.
No new runtime/development project dependency, service, scheduler, Chrome permission or
experimental capture strategy was added. Existing API request/response contracts remain;
storage management adds authenticated endpoints and capture JSON gains a defaulted archive flag.

- Added a focused capture storage application service, typed retention/usage contracts,
  administrator Settings controls, dry run and explicit idempotent cleanup.
- Added persistent upload-playlist caching, all-upload incremental discovery, batched unknown-ID
  metadata, app-owned HTTP client lifetime and per-run accounting.
- Added bounded JPEG verification caching, indexed active counts, streamed queue candidates,
  composite SQLite indexes, WAL/FULL synchronization and five-second busy timeout.
- Added durable capture PDF/JPEG publication and exact PDF-stream verification; previews take
  a bounded byte snapshot under the job transaction to avoid concurrent-cleanup file races.
- Defaulted the extension popup/pool to one worker; suppressed overlapping heartbeat requests
  and abort assignments on 401/409; retained existing release/ownership/decoded-frame logic.
- Fixed normal pairing polls exhausting the former shared ten-request/minute budget; retained
  strict wrong-secret lockout and pruned stale session/rate-limit state.

Quality, muting, 480p target/360p fallback, JPEG85, decoded timestamp validation, backend retries,
one unacknowledged screenshot per worker and PDF concurrency one remain unchanged.

## YouTube discovery

Ordinary keywords retain YouTube `search.list` semantics, including its search operators and
matching behavior. Replacing those calls with a local title/description filter is not equivalent
and was deliberately avoided. A channel keyword of **`*`** explicitly selects all uploads:

1. Cache `channels.contentDetails.relatedPlaylists.uploads` in existing `app_settings`, keyed by
   canonical channel ID, across manual runs/restarts.
2. Walk upload `playlistItems.list` pages inside the rolling publication window; stop on an
   entirely older page. Preserve candidates with missing/unparseable dates conservatively.
3. Batch unknown, deduplicated IDs through `videos.list` (up to 50). Known persisted videos
   skip repeated metadata calls and retain processing/exclusion history.
4. Retain paginated live/upcoming searches because uploads do not reliably expose those events.
   Defer ongoing streams and reconsider them on subsequent manual runs. Completed streams with
   valid duration remain eligible; configured title exclusions remain effective.
5. Guard repeated page tokens, API/JSON errors and quota exhaustion; retain earlier inserts.

The app-owned httpx client is closed on shutdown. Local quota counters now survive consecutive
manual runs within the process, and summaries report each run's request deltas. Restarting the
backend resets local counters; Google's quota enforcement and usage from other clients remain
authoritative. No automatic discovery is installed. Existing immutable video metadata is not
periodically refreshed; live/upcoming candidates are not stored as completed/known videos.

Official documentation checked on 2026-11-30:
[quota calculator](https://developers.google.com/youtube/data/determine_quota_cost),
[playlistItems.list](https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list),
[search.list](https://developers.google.com/youtube/data/reference/rest/v3/search/list).
The current docs specify separate 100-call/day Search Queries and 10,000-unit/day general pools;
search costs one call in its own bucket, while channels/playlistItems/videos reads cost one unit
in the general pool. Pagination/retries consume additional calls. The older 100-general-units
per search description was not reintroduced. Normal keyword channels still need search calls;
all-upload mode additionally needs live/upcoming searches. No universal quota reduction is claimed.

## Screenshot lifecycle and integrity

Default retention is 30 days after the job's last update, persisted in app_settings. Only explicit
manual cleanup exists. Automatic deletion is false by default and requests to enable it are
rejected pending an approved later implementation. No cleanup was run against existing user media.

Eligibility requires completed state, every scheduled committed frame, a committed nonzero PDF
size matching the actual file, exact PDF page count, and embedded JPEG extension, dimensions,
size and SHA-256 matching every source record. Existing originals are checked too. Damaged or
missing originals without an archive marker block deletion. The PDF and directory are flushed
before the archive marker is committed. Deletion rechecks completed state/version under the same
SQLite write serialization as processing. The marker precedes unlinking so partial failure remains
recoverable. Only known registered JPEG paths are deleted; unknown/historical media are untouched.

Preview restores one original JPEG from its verified PDF page, returning a bounded byte snapshot
so cleanup cannot unlink the response before it is read. Regeneration restores all originals;
explicit PDF deletion restores archived originals first. Failure leaves the PDF recoverable.
Incomplete, queued, assigned, capturing, retrying, failed, paused, cancelled, intervention and
PDF-generating jobs remain protected. Symlinks and invalid job paths are refused.

Statistics cover registered capture JPEGs/PDFs, not total volume allocation, logs, orphan files,
database backups or historical video/slide storage. Inspection is explicit and potentially costly
on large libraries; it is not a routine progress poll. Preview can make screenshot usage increase
again. Backups must include both database metadata and the verified PDFs after cleanup.

## Database, resource and repository audit

Additive migration `a2f3b4c5d6e7` adds `(status, created_at)` and `(video_id, created_at)` indexes.
No previously applied migration was edited and no historical table/index was removed. The queued
query plan changed from a status-index search plus temporary sort to the composite index without
the sort. Assignment counts no longer deserialize every historical job; queued candidates stream
in bounded batches. Existing dashboard latest-job queries, worker summaries, video PDF availability
and unified Library pagination use batched/SQL operations rather than per-row file checks.

The 4,096-entry JPEG verification cache contains booleans, not image bytes. Keys include expected
hash and device/inode/size/nanosecond mtime/ctime; same-size modifications invalidate it. Initial
and changed inputs still hash; dashboard progress continues using committed metadata. PDF input
pixmaps/encoded temporaries are released per iteration; the PyMuPDF document still holds its
working representation until publication. Full PDF generation remains outside DB write locks;
publication verification, archive recovery and destructive cleanup serialize relevant file/metadata
changes and can briefly delay other writers. No weakening of image verification was made.

Audit retained current dependencies/UI components/historical schemas where they remain used or
preserve provenance. No standalone source file or project dependency was removed. Replaced the
obsolete screenshot-path response helper with byte snapshots, removed per-request HTTP-client
construction and repeated unchanged-JPEG reads, and retained necessary regression fixtures.
No debug utility, IndexedDB store, obsolete Chrome permission, video downloader, image deduplication,
enhancement, OCR/AI, FFmpeg/Deno/OpenCV or scheduler was introduced. Existing Docker runtime packages
remain minimal; no justified further package removal was found. Historical reports/media remain.

## Security findings and verification

- Existing administrator Bearer/session auth, expiry, HttpOnly cookies, origin/CSRF validation,
  HTTPS checks, pairing approval/single-use issuance/revocation, ownership/generation rejection,
  upload size/JPEG validation and bounded paths retain regression coverage.
- Normal two-second pairing polling previously hit its shared ten-request limit after roughly
  20 seconds. Separate polling permits 180 requests/minute/IP, sufficient for four installations;
  five wrong secrets still cause lockout. Thirty valid pending polls are regression-tested.
- PDF resolver now rejects symlinks. Cleanup rejects missing, corrupt or mismatched sources/PDFs;
  concurrency/interruption tests verify preservation and recovery.
- Session creation removes expired sessions; limiter sweeps remove idle client buckets. Extension
  heartbeat requests cannot accumulate while an earlier request is pending.
- Configured administrator/API secrets were checked against both production bundle trees and
  were absent. Installation credentials were not copied to frontend assets, URLs or logs.
- `npm audit --json`: frontend **0** known advisories (including dev dependencies), extension **0**.
  Temporary `uvx pip-audit --disable-pip --no-deps` against frozen exported backend runtime pins:
  **No known vulnerabilities found**. No audit dependency was added to the project.
- Docker exposes only loopback frontend 8080, backend is private, runtime UID is 10001 and retired
  executables are absent. Channel/discovery/exclusion metadata APIs retain their existing private
  network access model; remote deployments still require HTTPS and trusted whole-application access
  control. This is not a public multi-user authorization system or an OS-image penetration test.

## Actual automated checks

| Check | Actual result |
| --- | --- |
| Initial backend baseline | 186 passed, 29.07s |
| Final complete backend Pytest | **211 passed**, 36.81s; five existing PyMuPDF/SWIG deprecation warnings |
| Complete extension Vitest | **82 passed**, eight files |
| Complete frontend Vitest | **52 passed**, twelve files |
| Local isolated Playwright | **13 passed**, final run 9.3s |
| Docker isolated Playwright | **13 passed**, final run 14.3s |
| Ruff lint / format | Passed; 84 Python files already formatted |
| Strict mypy | Passed: 81 configured app/migration/test files plus all three scripts |
| Extension ESLint / Prettier / strict TypeScript / production builds | Passed |
| Frontend ESLint / Prettier / strict TypeScript / production build | Passed |
| Backend compileall production source check | Passed; container starts current production source |
| Fresh/existing Alembic | Fresh fixture upgrades, previous-head upgrade, backup/failure-abort regressions, metadata checks passed |
| Container Alembic | `No new upgrade operations detected` at new head |
| Compose config / images / recreation / readiness | Passed; both normal deployment containers healthy, readiness 200 |
| Git whitespace | Passed |

A Docker E2E attempt initially found a fixture race: polling happened before approval's HTTP
response completed and returned pending instead of a token. The test now waits for the approved
request to disappear before polling; complete local/Docker reruns passed. No production pairing
contract was weakened. Initial sandbox binding/audit restrictions were resolved by authorized
isolated server/advisory calls. Trial PDF header-profile optimization failed with this installed
PyMuPDF build and was removed; normal pixel validation remains. Failed intermediate runs are
not counted as passes.

Backend coverage includes storage policy/auth/dry-run, age protection, all non-completed states,
corrupt PDF/JPEG, missing originals, symlinks, interrupted/repeated cleanup, exact preview,
regeneration/deletion after cleanup, simultaneous preview/cleanup, changed-file cache invalidation,
streamed claims, playlist cache/pagination/events/quota/repeated tokens, skipped metadata, malformed
API JSON/list shape, and reused HTTP client/per-run quotas. Existing recovery/security tests remain.
Dashboard tests exercise retention confirmation, dry run, errors and logged-out behavior. Extension
regression verifies non-overlapping heartbeats and timer release. E2E covers all pages at desktop
and mobile sizes, channels, filtering, selected queueing, intervention, worker registration,
screenshots, pairing/settings, Library preview/download/ZIP, recapture and storage cleanup/recovery.

Docker HTTP-worker recovery separately persisted one frame and pairing across backend restart,
resumed only missing timestamps 60/120, completed a three-page PDF and verified every extracted
JPEG exactly. Forced container recreation retained fixture state; production preservation is below.
These are HTTP fixtures, not actual YouTube captures.

## Actual benchmark measurements

macOS host, Python 3.12. Single before/after samples, subject to OS/cache/load variation;
not statistically controlled capacity results. HEAD implementations were loaded for the baseline.
No live Chrome/YouTube throughput, CPU, playback bandwidth or 1/2/4-worker speedup is claimed.

Four simulated HTTP workers each uploaded 100 native 854×480 JPEG85 screenshots with concurrent
heartbeats. This fixture uses small solid-color JPEGs: **2,137,600 payload bytes** total. Peak RSS
includes the in-process backend, HTTP fixture and generator, not a separately measured daemon.

| Measurement | Before | After |
| --- | ---: | ---: |
| 400 uploads, four simulated workers | 3.604s | 3.072s |
| Concurrent heartbeat count | 164 | 148 |
| Heartbeat mean / max latency | 19.29 / 340.76ms | 18.08 / 468.13ms |
| Changed/missing-frame detection | 4.04ms | 2.71ms |
| Dashboard mean / p95 (30 polls) | 2.27 / 2.48ms | 2.37 / 2.62ms |
| Jobs page mean / p95 (30 polls) | 1.56 / 1.93ms | 1.66 / 1.88ms |
| PDF Library mean / p95 (30 polls) | 2.65 / 3.81ms | 2.87 / 5.41ms |
| SQL statements per dashboard / jobs / Library poll | 10 / 4 / 2 | 10 / 4 / 2 |
| Combined fixture process peak RSS | 136,790,016 bytes | 133,791,744 bytes |
| Cleanup dry run, 400 JPEGs | unavailable | 0.0543s |
| Verified cleanup, 400 JPEGs | unavailable | 0.1167s |
| Reclaimed fixture bytes | unavailable | 2,137,600 |
| Preview after cleanup | unavailable | exact original bytes verified |

Heartbeat sample counts vary because the concurrent loop runs until uploads finish. Maximum
heartbeat latency and some poll timings were worse in the after sample; no across-the-board
latency improvement is claimed. Query statement counts remain fixed for this four-job fixture;
large-scale production Library/contains-search behavior was not established by these samples.

A separate high-entropy fixture uses **500 distinct** seeded textured 854×480 JPEG85 images,
changing visible blocks each frame. Unlike the small equal-image fixture, these generate large
PDFs and exercise memory. Every PDF is validated for page count and image dimensions.

| Measurement | Before | After |
| --- | ---: | ---: |
| Inspect 500 JPEGs × 100 polls | 11.660s | 0.988s |
| 300-page PDF | 18.427s | 19.218s |
| 500-page PDF | 29.502s | 33.305s |
| 300-page file size | 159,168,649 bytes | 159,168,649 bytes |
| 500-page file size | 247,446,236 bytes | 247,446,236 bytes |
| Combined fixture/generator peak RSS | 381,747,200 bytes | 339,378,176 bytes |

The cache reduced repeated JPEG inspection; PDF generation was slower in this sample despite
lower peak RSS. No PDF throughput improvement is claimed. Inputs are synthetic stress data,
not representative educational-content measurements, and larger schedules still need adequate
RAM/disk. JPEG/PDF publication favors durability/integrity over reducing synchronization costs.

Reproduce in backend with `PYTHONPATH=. uv run python scripts/benchmark_capture.py --textured`
and `PYTHONPATH=. uv run python scripts/benchmark_workers.py`. `benchmark_capture.py --baseline`
loads HEAD infrastructure implementations. The worker baseline was run with the script against
an isolated `git archive` of HEAD backend source via PYTHONPATH and `--baseline` (which skips
storage features absent from HEAD). Scripts never use application storage or live services.

## Source and image measurements

| Measure | Before | After |
| --- | ---: | ---: |
| Python/TS/TSX/CSS/HTML physical source lines | 27,517 | 29,177 |
| Files in that count | 169 | 176 |
| Backend Docker image `.Size` | 102,920,712 bytes | 102,940,450 bytes |
| Frontend Docker image `.Size` | 23,226,186 bytes | 23,227,832 bytes |

Source counts cover backend/frontend/extension source, tests, migrations and scripts, excluding
venvs, node_modules, dist, caches and test outputs; they exclude Markdown, locks and generated
media. This phase adds lifecycle functionality/regressions, so source size increases. Docker
numbers are the local engine's exact reported `.Size` values, not cross-platform uncompressed
sizes or registry download promises. No dependency/image-size reduction is claimed.

## Files created, modified and removed

Created:

- `backend/app/services/capture_storage.py`
- `backend/migrations/versions/a2f3b4c5d6e7_capture_query_indexes.py`
- `backend/scripts/benchmark_capture.py`
- `backend/scripts/benchmark_workers.py`
- `backend/tests/test_capture_storage.py`
- `frontend/src/features/settings/storage-section.tsx`
- `frontend/src/features/settings/storage-section.test.tsx`
- `docs/MANUAL_ACCEPTANCE_CHECKLIST.md`
- `docs/OPERATIONS.md`
- `docs/PHASE8_2F_REPORT.md`

Modified:

- `README.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`
- Backend `app/api/capture.py`, `capture_dashboard.py`, `videos.py`; `app/domain/capture.py`;
  `app/infrastructure/capture_images.py`, `capture_models.py`, `database.py`, `pdf_generator.py`,
  `youtube_client.py`; `app/main.py`; `app/repositories/capture.py`, `channels.py`, `videos.py`;
  `app/services/capture.py`, `discovery.py`.
- Backend tests `test_capture_orchestration.py`, `test_capture_security_and_pdf.py`, `test_discovery.py`.
- Extension `popup.html`, `src/worker.ts`, `src/worker-lifecycle.test.ts`.
- Frontend `e2e/capture-dashboard.spec.ts`, `src/features/settings/settings-page.tsx`.

Removed files: none. Dependencies added/removed: none. Private `.env`, credentials and all
historical migrations are unchanged. Generated builds/caches/test screenshots and isolated
runtime artifacts are ignored rather than committed. No existing user media/evidence was deleted.

## Deployment and preservation

The existing `ytlecture2slide` Compose project was rebuilt and recreated at
**http://127.0.0.1:8080**, preserving `ytlecture2slide_application-data`. Backend/frontend are healthy;
backend is private, UID 10001, schema head `a2f3b4c5d6e7`, readiness 200, capacity **1**.
The pre-migration backup is
`/data/database/backups/app.256f1ebab41f444eb9e745326c818c28.db`, integrity checked and retaining
previous revision `f1a2b3c4d5e6`. Existing and fresh Alembic checks pass.

Before/after preservation checks matched **all 2,775 media hashes**, the **one installation
identity/token hash/status**, and **all 36 job IDs/statuses** (21 cancelled, 11 completed, four
failed). Database integrity is `ok`; no queued/active capture was introduced. Private configuration
was not edited. No user screenshot cleanup was executed. SQLite files themselves necessarily
change for the additive indexes/WAL mode; no claim of unchanged database file hashes is made.

Temporary Docker fixture containers were stopped with their named volumes retained. Their test
port 18124 is not a pairing target. Regular Chrome was untouched. Rebuilt extension output is
available locally; the user should reload the existing unpacked extension without clearing its
pairing when ready to test. Administrator sessions expire across backend restart as designed;
installation credentials remain valid.

## Acceptance, limitations and pending work

The assigned non-manual implementation, automated checks, deployment preservation and required
documentation are complete. Operations/retention/backup/troubleshooting instructions are in
[OPERATIONS.md](OPERATIONS.md). Manual requirements and individual preconditions/actions/evidence/
pass criteria are in [MANUAL_ACCEPTANCE_CHECKLIST.md](MANUAL_ACCEPTANCE_CHECKLIST.md).

Pending user-assisted acceptance includes automatic muting/quality, background/collapsed/minimized
capture, decoded-frame accuracy, sustained four-worker capture, actual Chrome restart/MV3/network/
upload recovery, completed live 1/2/4-worker benchmarks, CPU/RAM/playback bandwidth and final
production capacity selection. Default capacity stays 1; automatic deletion stays disabled.

Known limits: browser reliability depends on actual YouTube/Chrome behavior; local quota counters
reset on process restart; keyword search calls remain necessary; upload ordering/lookback relies
on YouTube's uploads playlist; storage inspection may be expensive for large libraries; archived
recovery needs an intact PDF plus database and available disk; PyMuPDF needs memory for the
working document. Whole-application remote access control remains an operator responsibility.
Existing SWIG deprecation, jsdom download-navigation and Vite dependency-annotation/large-chunk
warnings are non-failing and were not hidden. No OS-level CVE scan or live resource certification
was performed. Independent test fixtures cannot establish production educational-content accuracy.

Stop here for user review. No later phase, automatic retention execution, production concurrency
increase or Git commit/push/merge is authorized by this completion report.
