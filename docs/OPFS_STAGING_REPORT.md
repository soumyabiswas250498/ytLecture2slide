# Temporary OPFS video staging — 2026-12-01

Implemented the approved OPFS plan as a Phase 9.6 follow-up. Extension build and offline checks
are complete; **actual Chrome memory/throughput acceptance remains pending**. No Chrome tools,
browser automation, live YouTube testing, backend deployment, commits, pushes or Phase 9.7 work.

## Implementation and architectural decisions

- Replaced production chunk-array retention with extension-private OPFS staging. A random file
  is created per acquisition; writes are sequential and use views of at most 1 MiB. No complete
  chunk collection or final full-video Blob construction remains in production acquisition.
- Cold offscreen initialization removes only `lecture-video-staging` before accepting work.
  Repeated initialization/service-worker wake preserves a live document's files. Startup deletion
  failures block claims and publish an explicit storage error. No previous-session media is adopted.
- Kept the approved **1 GiB shared staging limit**, covering incomplete/completed bodies and failed
  deletions. This is a storage counter, not a RAM limit. No added permission or RAM fallback.
- Closed writers before obtaining File snapshots; retained existing EOF, size, container, native
  metadata, SHA-256 and backend receipt checks. Upload sends the File directly through existing XHR;
  bounded checksum reads/cache and authenticated full-request retries remain unchanged.
- Kept the independent acquisition/controller boundary: the existing Blob-compatible result is
  narrowed to **File**, and the controller continues assigning opaque, owner/job-checked media IDs.
  This avoids unnecessary signature churn; files never travel through extension runtime messages.
- Preserved verified files for same-session pause/resume, backend-directed upload retry and lost-ack
  reconciliation. Receipt, cancellation, terminal failure and Clear Connection delete after I/O
  settles. Closed writer references are released; only handles/metadata/File snapshots remain.
- Cleanup is idempotent, waits for pending I/O and coalesces concurrent deletion attempts. Failed
  deletes remain charged/visible and block new acquisitions until resolved, including same-job
  retries. Clear Connection reports failure and preserves credentials if cleanup cannot finish.
- Storage initialization/write/close/read failures use explicit safe reasons and existing backend
  retry policy. Missing/changed files are not uploaded from cached snapshots. Pairing/preferences,
  UI layout, backend APIs, schema, source media and acquisition/SABR/QUIC behavior are unchanged.

Dependencies added: **none**. Chrome minimum and all manifest permissions/host grants match the
baseline build. The injected filesystem boundary permits deterministic Vitest failure fixtures.
Test-only memory doubles are excluded from production bundles.

## Tests and actual results

| Check | Result |
| --- | --- |
| Full extension Vitest | **373 passed / 32 files**, 1.23 s final run |
| Backend upload/access-protection/orchestration regressions | **59 passed**, 7.51 s; five existing SWIG warnings |
| Extension ESLint / Prettier | Pass |
| Extension strict TypeScript / production and content builds | Pass; `extension/dist` rebuilt |
| Backend Ruff lint / format | Pass, 114 files formatted |
| Backend strict mypy | Pass, 111 source files |
| Manifest compatibility / test-double exclusion | Pass |
| Git whitespace check | Pass |

New checks cover ordered writes, close-before-read, original File identity during upload/retry,
1 MiB write views sharing their source buffer, concurrent write rejection, atomic four-worker
budget enforcement, failed writes/close/read/deletion, cancellation during I/O, stale-directory
permission failure, cold startup versus wake, missing files, terminal failure, receipt cleanup,
cleanup retries and credentials preserved on failed Clear Connection. Repeated fixture workloads
exercise 1,000 four-worker cycles plus 100 additional cycles without accumulating files, open
writers or charged bytes. Existing real-SABR synthetic fixtures still verify network/segment retry,
exact content and cancellation without live acquisition.

Existing Rollup/Zod annotation warnings remain non-blocking. Frontend and backend application code
were not changed by this follow-up; no Docker rebuild, migration or deployment was needed.

## Memory and performance evidence

Structural checks establish no full-video JavaScript chunk array, one awaited write per acquisition,
at most 1 MiB per write view and direct File upload. These are **not Chrome RSS measurements**.
No before/after RAM reduction or throughput improvement is claimed.

The SABR SDK pushes output without consumer backpressure. Slow disk can move buffering upstream;
SDK/native-browser/OS caches are outside the store's write bound. This remains a manual release
gate: compare matched baseline/OPFS runs and stop rollout if memory simply moves upstream or
integrity/throughput regresses. No SDK/network workaround was introduced.

[Memory acceptance procedure](OPFS_MEMORY_ACCEPTANCE.md) includes three matched runs per variant,
one/four workers, post-download retention, peak upload, cleanup and slow-disk conditions. Local
build archives were saved outside Git:

- Baseline: `/tmp/ytlecture-opfs-baseline-extension.zip`
- OPFS: `/tmp/ytlecture-opfs-extension.zip`

Keep copies outside temporary storage if needed. Compare by restoring into the same unpacked
extension path and reloading its existing Chrome entry; preserve pairing and preferences.

## Files created and modified

Created:

- `extension/src/stream/opfs.ts`, `opfs.test.ts`
- `extension/src/stream/testing/fake-opfs.ts`, `fake-retention.ts` (tests only)
- `docs/OPFS_MEMORY_ACCEPTANCE.md`, `docs/OPFS_STAGING_REPORT.md`

Modified for this follow-up:

- Extension runtime: `extension/src/stream/retention.ts`, `acquisition.ts`, `controller.ts`,
  `offscreen.ts`, `failure.ts`, and `extension/src/stream-background.ts`.
- Tests: `acquisition.test.ts`, `acquisition-recovery.test.ts`, `controller.test.ts`,
  `download-trace.test.ts`, `media.test.ts`, `offscreen.test.ts`, `upload.test.ts`, and
  `extension/src/stream-background.test.ts`.
- Documentation: `README.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`, `docs/OPERATIONS.md`.

Earlier uncommitted Phase 9.6 changes were preserved. Generated builds/archives are not committed.

## Acceptance, limitations and pending work

Implementation, synthetic lifecycle/integrity/security checks, type/lint checks and extension
packaging pass. User choices are honored: completed media stays available for same-session upload
retry; OPFS failures never silently fall back to RAM. Physical OPFS files can survive a crash until
next successful cold initialization; there is deliberately no cross-session media recovery.
Storage quotas/eviction, disk latency and browser-managed buffering still apply. Individual SDK
chunks can exceed one write view; no global 1 MiB process-memory guarantee is made.

Pending: user-operated Chrome baseline/OPFS RAM and throughput measurements, real OPFS disk/quota
and cold-start behavior, and end-to-end authorized video-to-PDF acceptance. Reload the rebuilt
existing extension only as part of that acceptance procedure. Stop for user feedback afterward;
no Phase 9.7 or Canvas removal.
