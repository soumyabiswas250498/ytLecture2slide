# POC request, session and error alignment — 2026-11-30

## Implementation summary

Implemented the three user-approved changes after the read-only POC comparison:

- Native video fetch starts without awaiting background diagnostic registration. A pending or
  rejected tracking acknowledgment cannot delay the request. Tracking and the existing controller's
  backend progress/failure reports continue asynchronously; no backend endpoint was added.
- Session capture keeps the latest valid URL/token/configuration while watch metadata is pending,
  matching the POC. The selected session is frozen when both inputs are ready. Invalid captures,
  unrelated assignment keys and messages after cleanup cannot replace it.
- Safe SABR type/code details survive in exported diagnostics and worker explanations, for example
  `SABR: sabr.no_audio_selected (code 2)`. Parsing accepts only a bounded protocol identifier and
  numeric code in the exact SDK error shape. URLs, arbitrary messages and credentials are omitted.

The user explicitly retained 480p/360p-only selection. That code remains unchanged and now has an
explicit lower-resolution rejection regression test. Existing two SDK segment retries, backend
whole-download control, leases, retention and strict media verification remain in effect.

## Supporting reliability changes and architecture

Making registration asynchronous creates a legitimate ordering race. The background registry
buffers at most 64 early request identities with a 5-second logical expiry, including safe terminal
status if completion precedes registration. It binds later only on exact URL/method and the
verified offscreen document; ambiguous/unrelated matches remain unknown. Buffered records contain
explicitly selected identity fields, never request bodies, tokens or media buffers. As before,
private signed URLs are used only for matching and are never exported. Expiry is pruned on registry
operations, and Clear Connection clears these records.

The existing descriptor limit remains 64 with 120-second expiry. A separate bounded set of up to
64 finished-assignment identifiers, expiring after 120 seconds, prevents a registration arriving
after cleanup from reopening that assignment. No persistent storage or new Chrome permission
was introduced for correlation.

Session capture now uses the same observation queue as registration/navigation/cleanup. This
restores the POC's serialized session updates and prevents a delayed old capture from overwriting
the next resolver. Cancellation and timeout race the combined session/metadata wait, ensuring an
already-captured session does not prevent iframe cleanup while metadata is pending.

Registry lookup now returns the latest registered request, and the acquisition accepts evidence
only for its current request identifier. A recovered earlier QUIC error cannot be displayed as the
network cause of a later SABR failure. Existing raw network event logs remain available.

## Files created and modified for this follow-up

Created:

- `docs/POC_ALIGNMENT_REPORT.md` — this completion report.

Modified implementation:

- `extension/src/stream/acquisition.ts` — non-blocking diagnostic registration before immediate fetch.
- `extension/src/stream/session.ts` — latest valid session and combined-wait cancellation/timeout.
- `extension/src/stream-background.ts` — serialize capture with the observer lifecycle.
- `extension/src/stream/transport-client.ts` — safe SABR parsing and current-request evidence checks.
- `extension/src/stream/transport-contracts.ts` — optional internal `sabrError: {type, code}` detail.
- `extension/src/stream/transport-registry.ts` — bounded early events, late cleanup protection and
  latest-request lookup.
- `extension/src/stream/failure.ts` — show safe SABR identifiers in worker explanations.

Modified tests:

- `extension/src/stream/acquisition.test.ts`
- `extension/src/stream/session.test.ts`
- `extension/src/stream-background.test.ts`
- `extension/src/stream/transport-client.test.ts`
- `extension/src/stream/transport-registry.test.ts`
- `extension/src/stream/media.test.ts`

Updated documentation: `README.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `PLANS.md`, `CHANGELOG.md`.
Rebuilt ignored `extension/dist` artifacts. Preserved earlier uncommitted work. The standalone
`stream-download-poc`, dependency manifests/lockfiles, backend and frontend were not modified.

## Dependencies and public interfaces

No dependencies added. No public backend API, failure reason enum, database, migration, pairing,
or browser setting changes. Optional SABR detail is internal to extension diagnostics and worker
explanations; backend failure reports keep their existing validated reason strings and scheduling.
No deployment, commit, push or next-phase work was performed.

## Tests, lint and type checking — actual results

Commands run in `extension`:

| Check | Result |
| --- | --- |
| `npm test` | 286 passed across 28 files |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run format:check` | Passed |
| `npm run build` | Passed, including both Vite builds and TypeScript |
| `git diff --check` | Passed |

Coverage includes immediate fetch before pending/rejected registration can settle; early terminal
events before registration; ambiguous/unrelated/expired events; bounded buffers and disconnect;
late registration after cleanup; latest valid session among repeated/invalid/unrelated captures;
metadata-pending cancellation and timeout; serialized capture/cleanup/new registration; safe SABR
names/codes and malformed/sensitive rejection; stale QUIC evidence; and the retained resolution
policy. Existing real-SDK synthetic UMP recovery, strict media validation, controller and upload
tests also pass. Tests do not contact YouTube or modify the application database.

One intermediate test fixture used a constant request identifier rather than the actual registered
identifier; it was corrected to model real correlation. One test-local `let` failed prefer-const
lint; it was corrected. Final checks above pass. Vite still emits existing Zod comment-annotation
warnings, removes those annotations, and completes successfully.

Backend/frontend suites were not rerun because their code and shared contracts did not change.

## Acceptance status, known limitations and pending work

All three approved behavior changes and the retained resolution policy are implemented and
covered by passing automated checks. The built extension is ready to reload. Diagnostics remain
best-effort: missing service-worker state, expired events or ambiguous matches produce unknown
transport evidence and never block dispatch. Post-failure diagnostic lookup retains its bounded
grace/timeout; it is not on the video request dispatch path.

Ordinary Chrome download/upload/PDF validation remains pending. These tests establish local
behavior, not that persistent QUIC/SABR errors or low throughput on the user's network are fixed.
Native decoding and real YouTube sessions still require a live authorized lecture check.

Let existing complete-media uploads finish before reloading the unpacked `extension/dist` entry,
preserving installation and pairing. Then use one worker in ordinary Chrome for the affected
lecture, verify full download/upload and a readable PDF, and export Copy Full Logs if a failure
persists. Do not delete historical artifacts or reset backend retry budgets.
