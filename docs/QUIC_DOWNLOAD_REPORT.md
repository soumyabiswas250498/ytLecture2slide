# QUIC download diagnostics and manual mitigation follow-up

Date: 2026-11-30. Application changes: implemented and verified. Live QUIC-disabled comparison:
**pending user operation**. No Phase 9.6, new acquisition strategy, browser setting change,
production backend deployment, schema migration, commit, push or merge.

## Implementation summary

The supplied console shows Chrome media requests failing with
`ERR_QUIC_PROTOCOL_ERROR.QUIC_TOO_MANY_RTOS`. The earlier exported trace showed a partial download
failing after HTTP 200 with only a generic Error name, while per-chunk/reservation messages had
removed 739,988 older events. This follow-up preserves evidence for future failures and documents
the approved reversible browser comparison. It does not claim that application diagnostics can
repair a network path or independently force Chrome to use a different HTTP transport.

- Register actual native-fetch URL/method descriptors through the trusted background runtime bridge
  before issuing the unchanged SABR fetch. Request-object methods and explicit init methods are
  handled correctly; a previous request's HTTP status is cleared before the next request starts.
- Associate Chrome request IDs only with exact URL/method and a verified offscreen document at
  frame zero/tab -1. Ignore personal tabs, other documents and indistinguishable registrations.
  Browser request identity remains associated through redirects. Unassociated browser errors may
  still appear as safe diagnostic events, explicitly without an assignment.
- Retain safe evidence for starting-stream, reading-stream and media-validation failures: fixed
  application/SDK category, received bytes, current request's latest HTTP status and an available
  opaque Chrome network-error description. HTTP 200 headers are no longer the last useful event
  when the body subsequently fails. Raw exception messages and causes remain excluded from exports.
- Keep existing backend failure reason strings, retry budget/backoff, commands and ownership.
  Chrome error descriptions are diagnostic only, never inputs to retry/control policy. Library
  segment retries remain disabled (`maxRetries: 0`); partial failures release reservations and
  restart from zero only when backend instructions allow. Complete Blobs still support upload retry.
- Add a concise popup explanation for acquisition errors, distinct from the existing backend HTTP/
  synchronization errors. Known SDK protocol/content errors are described as stream-processing
  failures; unknown acquisition errors are not automatically labelled QUIC failures.
- Replace per-read `download.chunk` and `media.reserve` trace emissions with aggregate byte/chunk/
  retained-byte samples at most once per second per assignment, plus a terminal sample on success,
  failure or cancellation. Lifecycle, HTTP failures and partial-release events remain immediate
  trace emissions; the existing batched storage writer and log bounds are preserved.

## Architecture, interfaces and dependencies

The modular monolith and current extension acquisition engine remain. New focused extension
modules separate Zod runtime contracts, a private background registry, the offscreen diagnostic
client and aggregate tracing. The native fetch response/body is not wrapped or replaced; no extra
media request, buffering strategy, protocol override, retry loop or persistent media storage is added.

Internal messages `transportRegister`, `transportLookup`, `transportFinish` require the existing
extension identity and trusted offscreen URL. Registration additionally verifies the live offscreen
context/document ID; wrong document identities are rejected. They use the existing `{ok,data}` reply
envelope. Registration inputs are bounded and media-host/path validated. These actions are excluded
from generic runtime payload tracing, so signed descriptors cannot enter logs through that route.

Registry entries are in-memory only, bounded to 64, and ineligible for correlation after 120 seconds
(pruned on subsequent operations). Terminal network events remove the URL from their entry;
acquisition completion/failure/cancellation and Clear Connection remove matching entries. Service-worker
suspension/restart may discard diagnostics; acquisition remains operational. A missing bridge reply
is bounded to 500 ms and diagnostic unavailability is explicitly logged. Failure lookup gives Chrome
terminal events a 250 ms grace period, cancellable by the job's abort signal.

Results contain request IDs/status/opaque bounded network descriptions, never signed URLs, headers,
cookies, tokens or media. Unknown browser description formats are replaced with `unavailable`.
Fixed SDK classifications exclude arbitrary upstream content. Browser errors are not parsed to drive
application behaviour, consistent with [Chrome webRequest documentation](https://developer.chrome.com/docs/extensions/reference/api/webRequest).

Public HTTP APIs, database schema, job payloads, authentication, pairing, download/processing
capacities and the standalone POC remain unchanged. No new extension permission or dependency.

## Verification and actual results

| Check | Result |
| --- | --- |
| Complete extension Vitest | **250 passed / 27 files** |
| Complete backend Pytest | **282 passed**, five existing PyMuPDF/SWIG warnings |
| Complete frontend Vitest | **86 passed / 16 files** |
| Local isolated Playwright | **15 passed** |
| Docker isolated Playwright | **15 passed** |
| Extension/frontend ESLint, Prettier, strict TypeScript | Passed |
| Extension Vite/offscreen/worker/popup and content builds | Passed; rebuilt ignored `extension/dist` |
| Frontend production build | Passed |
| Backend Ruff lint/format and strict mypy | Passed; 101 formatted Python files, 98 checked source files |
| Whitespace/diff validation | `git diff --check` passed |

New tests cover:

- Actual acquisition receiving HTTP 200 then failing during body reads: retains 40 received bytes
  and the browser transport diagnostic, releases all partial bytes, performs exactly one native
  fetch, does not validate/publish incomplete media, and keeps library retries disabled.
- Four-worker assignment isolation, exact document/method matching, unrelated personal-tab and
  unproven-context exclusion, ambiguous descriptors, redirect identity, bounded expiry/eviction,
  terminal cleanup, Clear Connection and service-worker diagnostic loss.
- Trusted runtime message validation and absence of signed URLs in exported background traces.
  Unassociated browser errors remain unassociated. Missing replies time out without controlling
  acquisition; late terminal events can supply diagnostics during the bounded grace period.
- Known application/SDK diagnostic classifications, generic unknown errors, intentional cancellation,
  unchanged backend failure reasons, safe popup explanations and honest per-request HTTP status.
- 300,000 simulated read/reservation operations: at most 31 aggregate progress events, correct final
  byte/chunk counters, no per-chunk/reservation events, bounded trace storage with zero dropped
  events and retained session/failure evidence. Independent assignment counters sample separately.
- Existing backend and extension coverage continues to verify bounded backend retries, cancellation,
  incomplete-download rejection, full-Blob upload retry, receipt verification and historical PDFs.

All tests used mocks, synthetic media and isolated fixture workers. Regular Chrome and live YouTube
acquisition were not operated. Local/Docker E2E verifies retained dashboard/backend workflow; it does
not exercise a real QUIC connection. Existing jsdom navigation diagnostics, dependency Rollup annotation
warnings, frontend bundle-size warning and SWIG deprecations remain nonfatal. No tests were skipped
or weakened to pass; initial new-test lint/type issues were corrected before final verification.

## Deployment and data preservation

Only the extension needs manual reload. No backend/frontend production recreation or application-data
volume mutation was performed for this follow-up. HTTP contracts and database schema did not change,
so no migration or new production database backup was necessary. Private configuration, credentials,
pairing, existing media/job history and production capacities were not modified.

Docker E2E used `quic-diagnostics-fixture` with a separate application-data volume, test-only credentials,
no YouTube API key and loopback port 18080. That stack was stopped after validation, without removing
its volume. Production port 8080 was not used by mutable fixtures. Generated builds/test artifacts
remain ignored by Git; no generated media/database/credentials were added to source control.

## Manual QUIC-disabled comparison

This is the pending transport mitigation, performed by the user, not by the agent:

1. Keep capacity and selected workers at one. Pause the acquisition queue and affected job.
   Allow complete downloaded Chrome-held Blobs to finish uploading before shutdown; pausing alone
   does not make them durable. Never Clear Connection, remove the extension or reset application data.
2. Fully quit Google Chrome yourself. Launch the same profile from macOS Terminal:

   ```sh
   open -a "Google Chrome" --args --disable-quic
   ```

   Chromium defines this browser-level switch to disable QUIC. It is an external comparison, not
   a new application acquisition strategy. [Chromium switch definition](https://chromium.googlesource.com/chromium/src.git/+/82171fab092ec778bbec44b521a0f73495e7783e/chrome/common/chrome_switches.cc)

3. Verify `--disable-quic` in `chrome://version`. Reload the existing unpacked `extension/dist` entry
   through `chrome://extensions`, retaining its installation/profile and pairing. Open the popup and
   verify connection and one selected worker. Dashboard sessions can require signing in separately.
4. Resume the affected job/queue through supported dashboard controls and Start workers. If its retry
   budget is exhausted, use confirmed Recapture to create a separate job preserving the old record.
   Never reset retry counts or overwrite original artifacts. In offscreen DevTools inspect the Network
   Protocol column and confirm non-QUIC media transport (for example h2).
5. Require the complete affected authorized lecture to download, upload durably, pass native validation,
   extract screenshots and finish a verified PDF. Passing its former 25.6% failure point is not acceptance.
   Record the job identity, protocol, outcome and new Copy Full Logs output; avoid sharing raw signed URLs.
6. Fully quit and launch normally without the switch to restore the normal browser transport choice.
   The application does not alter Chrome flags, managed policies or any personal tab.

If the QUIC-disabled run still fails, record that mitigation as unsuccessful and retain the safe
correlated evidence. Investigate the network/CDN path, including a controlled alternate-network
comparison, before proposing an acquisition strategy change. Do not claim a proven networking fix
from synthetic tests or increase retries to conceal repeated failures.

## Acceptance status, limitations and pending work

**Application hardening accepted by automated checks:** scoped correlation, safe HTTP-200 body-read
failure evidence, aggregate trace bounds, unchanged backend retry/retention/security contracts, clean
builds and regression suites. The approved code implementation is complete.

**Live transport resolution pending:** no browser flag was changed and no QUIC-disabled lecture was
acquired by the agent. Chrome controls protocol selection; this extension has no per-fetch protocol
selector. The browser comparison may mitigate the observed failure but cannot guarantee repair of
Wi-Fi/router/ISP/VPN/CDN conditions.

Browser descriptions vary between versions; the RTO suffix is displayed only when Chrome actually
supplies it. Missing/ambiguous identities, TTL/size eviction, delayed terminal events beyond the grace
period, or service-worker loss can leave network details unknown. HTTP status remains separate from
body completion and validation. Partial byte-level resumption remains unsupported; accepted complete
Blobs remain ephemeral across offscreen/browser loss. Existing bounded retry and media validation
limits remain. Earlier discarded logs/error messages cannot be reconstructed.

Pending: user reload, QUIC-disabled test, complete lecture/PDF evidence and review. No Phase 9.6,
commit, push or merge.

## Files created, modified and removed

Created:

- `docs/QUIC_DOWNLOAD_REPORT.md`
- `extension/src/stream/download-trace.test.ts`
- `extension/src/stream/download-trace.ts`
- `extension/src/stream/transport-client.test.ts`
- `extension/src/stream/transport-client.ts`
- `extension/src/stream/transport-contracts.ts`
- `extension/src/stream/transport-registry.test.ts`
- `extension/src/stream/transport-registry.ts`

Modified:

- `ARCHITECTURE.md`
- `CHANGELOG.md`
- `PLANS.md`
- `README.md`
- `REQUIREMENTS.md`
- `extension/src/stream-background.test.ts`
- `extension/src/stream-background.ts`
- `extension/src/stream/acquisition.test.ts`
- `extension/src/stream/acquisition.ts`
- `extension/src/stream/controller.ts`
- `extension/src/stream/failure.ts`
- `extension/src/stream/retention.ts`

Removed files: none. Removed per-chunk/per-reservation trace emissions; retained legacy code and tests.
