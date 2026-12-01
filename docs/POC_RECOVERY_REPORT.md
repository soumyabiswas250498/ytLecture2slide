# POC download recovery correction — 2026-11-30

## Implementation summary and comparison

The standalone POC and integrated extension both lock googlevideo to 4.1.1 with the same package
integrity. Inspection compared their SABR setup, format mapping, credentialed fetch, hidden iframe
session capture/removal, watchdogs, output validation and retry handling.

| Behavior | Standalone POC | Integration before correction | Current integration |
| --- | --- | --- | --- |
| SDK failed-segment retries | 2 | 0 | 2 |
| First-byte / media-stall watchdog | 12 s / 25 s | 12 s / 25 s | 12 s / 25 s |
| Credentials | include | include | include |
| SDK request cancellation | Replaced with owner signal | Replaced with owner signal | Composed with acquisition signal |
| Whole-download retry scheduler | POC local queue | Backend | Backend |
| Output acceptance | May finalize stalled >=98% | EOF, exact bytes, container, native metadata | Same strict checks |
| Current error on fresh acquisition | Cleared | Could retain prior failure | Cleared; history preserved |

The concrete recovery regression was setting `maxRetries: 0`. googlevideo's `executeWithRetry`
wraps both fetching and parsing streaming response bodies. Removing those retries made a single
transport or SABR failure terminate acquisition and discard its partial media, even when the next
segment attempt could succeed. Restoring two retries allows the SDK to recover in the same stream
with its own completed-segment deduplication and partial-segment cleanup. The SDK uses 500 ms then
1,000 ms exponential retry delays and also respects server-directed request backoff.

This correction does not establish that application code caused Chrome's QUIC connection error
or YouTube's SABR error. It restores the recovery behavior lost when integrating the POC. Both
failure modes can still exhaust recovery or trigger the unchanged stall watchdog.

## Files created and modified for this correction

Created:

- `extension/src/stream/acquisition-recovery.test.ts`: real installed SDK with synthetic UMP and
  protobuf responses; no live network access.
- `docs/POC_RECOVERY_REPORT.md`: this completion report.

Modified:

- `extension/src/stream/acquisition.ts`: named two-retry SDK policy, named existing timeout values,
  composed SDK/request and acquisition signals, and cancellation guard before native fetch.
- `extension/src/stream/controller.ts`: clear the visible error when starting a fresh acquisition.
- `extension/src/stream/acquisition.test.ts`: bounded recovery expectations and signal regressions.
- `extension/src/stream/controller.test.ts`: automatic retry error/history, lease cancellation and
  single terminal failure-report assertions.
- `README.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`: current recovery
  policy, user approval superseding zero-SDK-retry rules, validation and operational guidance.

Rebuilt ignored `extension/dist` artifacts. Existing uncommitted QUIC diagnostic changes were
preserved. The standalone `stream-download-poc` was read without modification.

## Architectural decisions and dependencies

- Reuse SDK segment recovery; add no custom retry loop, job queue or byte-resume implementation.
- Backend whole-download classification, budgets/backoff, leases, generations, pause/cancel and
  upload authorization stay authoritative. Complete retained Blobs remain reusable for upload.
- Cancellation prevents subsequent native fetch even if an SDK backoff wakes after abort.
- Keep the existing watchdogs and strict completeness/structural/native metadata checks. A stalled
  98% video remains a failure; potentially truncated media is not uploaded as successful output.
- No dependencies, permissions, HTTP API changes, schemas or migrations added. No backend
  deployment, browser settings changes, commit, push or phase advancement performed.

## Tests executed and actual results

| Command (in extension) | Result |
| --- | --- |
| `npm test` | 265 passed across 28 files |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run format:check` | Passed |
| `npm run build` | Passed, including TypeScript and both Vite builds |

Vite reported dependency comment-annotation warnings from Zod; it removed those annotations and
both builds completed successfully. No new build failure or type/lint error remains.

The real-SDK recovery suite has ten scenarios: network and SABR recovery after partially delivered
responses; exhaustion for both failure types; successful final allowed retry with 500/1,000 ms
timing; in-flight cancellation; cancellation during retry backoff; first-byte and media-stall
watchdogs during server-directed backoff; and exact-byte rejection after SDK completion.

Recovery responses deliberately repeat a completed segment and include an unfinished segment
before failure. Tests compare every output byte against the expected Blob, exercise real SDK
bookkeeping and real container checks, and verify retention cleanup on failures. Session discovery,
fetch and native media decoding are mocked; the SDK, UMP parser and protocol encoders are real.
Additional unit tests cover SDK signals supplied in Request/init, cancellation during diagnostic
registration, lease cancellation, backend failure reporting, and stale visible error/history.

Frontend/backend suites were not rerun: this correction changes no code or shared contracts there.
The existing extension suite includes session/security, retained-media, upload and controller
regression coverage. Tests never use live external services or the application database.

## Acceptance criteria, known limitations and pending work

- Implemented and automated: two bounded SDK retries, correct output after recoverable failures,
  exhaustion, no repeated native fetch after cancellation, lease/watchdog cleanup, stale-error
  clearing with retained history, and unchanged strict incomplete-media rejection.
- Complete: extension checks and rebuilt bundle, documentation, no new dependencies or public
  interfaces, and preservation of existing working-tree changes.
- Pending: ordinary Chrome validation of the affected authorized lecture through full download,
  verified upload and readable PDF. No live Chrome download was performed by the agent.
- Persistent QUIC errors, permanent SABR/session errors and sustained low throughput remain
  possible. The two-retry limit is per failed segment, not a global request count; backend leases,
  job controls and watchdogs still bound the acquisition lifetime. Browser/offscreen loss still
  requires backend-authorized reacquisition of incomplete media.

## Manual rollout

1. Let active complete-media uploads finish before reloading the extension, because Chrome-held
   Blobs are ephemeral. Preserve the existing installation and pairing.
2. Reload the existing unpacked `extension/dist` entry in `chrome://extensions`.
3. For the normal-transport comparison, fully quit any Chrome process launched with
   `--disable-quic`, then launch Chrome normally and verify that switch is absent in
   `chrome://version`. The application itself does not alter Chrome flags.
4. Use one download worker and the affected authorized lecture. Resume/retry through existing
   controls within its budget, or use confirmed Recapture if exhausted. Do not reset budgets or
   delete historical artifacts.
5. Confirm download, upload and PDF completion and inspect the PDF. Export Copy Full Logs if
   failure persists; `sabr.start` records `maxRetries: 2`. Synthetic recovery is not proof of live
   QUIC resolution or higher throughput.
