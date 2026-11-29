# Single dashboard deployment correction

Date: 2026-11-29. Branch: `feature/chrome-extension-capture`.

1. **Summary:** promoted current code to the original `ytlecture2slide` stack on
   `http://127.0.0.1:8080`. Stopped `ytlecture-phase82e-final` (18083) and
   `ytlecture2slide-cleanup` (18082). All original/test volumes retained. The extension
   continues using 8080 with its existing installation credential; no re-pairing required.
2. **Files:** updated README.md, PLANS.md, CHANGELOG.md, docs/PHASE8_2E_REPORT.md;
   created this report. Private runtime configuration snapshot and orchestration logs are
   temporary `/tmp` artifacts, not source files. No private configuration values printed.
3. **Architecture:** one user-facing deployment; same frontend proxy/backend/database.
   Existing runtime configuration and original named volume reused, not replaced by fixtures.
4. **Dependencies:** none added or removed; application source unchanged in this correction.
5. **Actual checks:** SQLite backup created and integrity-checked before upgrade. Post-upgrade
   `PRAGMA integrity_check` passed. Installation ID/token-hash/status fingerprint, 63 video
   identity/title records and historical PDF metadata fingerprints unchanged. All three
   existing PDF SHA-256 hashes unchanged. Authenticated readiness, extensions, dashboard and
   PDF Library routes returned 200 through the frontend proxy with the correct loopback Host.
   An initial internal-host smoke request was correctly rejected by production HTTPS checks;
   retry with the actual dashboard Host passed. Docker build/start and Alembic check passed.
6. **Lint/types:** no application-code changes; prior phase's passing checks remain applicable.
   `git diff --check` passed for the documentation updates. No repeat unit-test claim made.
7. **Acceptance:** single dashboard on 8080; preserved pairing and original records/PDFs;
   temporary dashboards stopped without deleting data.
8. **Limits:** backend restart expires administrator browser sessions; sign in again using the
   existing `CAPTURE_ADMIN_TOKEN` if prompted. This does not revoke the extension credential.
   Live four-tab YouTube capture verification remains pending from Phase 8.2E.
9. **Pending:** user acceptance and authorized live capture verification. No commit/push/merge
   or Phase 8.2F work performed.

Use 8080 for both dashboard and extension. “Backend connected” means extension pairing has
already succeeded. Queue lectures from Videos, then use Start workers in the extension.
