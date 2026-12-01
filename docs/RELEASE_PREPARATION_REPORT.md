# Experimental branch release preparation

Date: 2026-12-01 (Asia/Kolkata). Scope: prepare Phase 9.1–9.8 for a PR into `main`.
No Phase 9.9 implementation, production branch creation, deployment or merge authorized.

## Repository and implementation audit

- Current branch: `experiment/stream-download-capture`; starting HEAD `df0377b`.
- Starting worktree/index clean, including untracked files. Existing Phase 9.1–9.8 work already
  committed and pushed; no implementation needed restaging.
- Refreshed origin: `main` at `8eef01c` is an ancestor, 19 commits behind starting HEAD, zero ahead.
  Merge requires no conflict resolution at inspection time. GitHub PR state remains authoritative
  if either branch changes.
- Branch diff: 338 files, 41,820 insertions, 18,110 deletions before release preparation.
  History and changed paths include contracts, stream acquisition, complete uploads, backend
  processing, dashboard/readiness, authentication, recovery/OPFS, Canvas retirement and Phase 9.8
  production preparation. Phase 9.1–9.8 reports, including 9.5A/corrections, are present.
- Canvas fallback `feature/chrome-extension-capture` and its origin ref remain at `9f9240a`.
  Standalone `stream-download-poc/` retained and independently built.

## Security review

- Reviewed `.gitignore`, tracked filenames/content and branch-only commit diffs for recognizable
  private keys, GitHub tokens, Google API keys and AWS access-key IDs. No matches for those
  credential patterns. Assignment review found synthetic test/benchmark settings only; environment
  templates contain empty credential values. Pattern scans cannot prove absence of every secret.
- No tracked private environment files, databases, backups, downloaded videos, screenshots,
  generated PDFs or build output found. No tracked file is ignored by the final rules.
- Closed ignore gaps for credential JSON/private keys/local configs, screenshots/downloads,
  additional video formats, backups, partial downloads, temporary files, logs and build caches.
  All 15 representative secret/data/artifact path probes are ignored.
- Staged files must be reviewed again before the release commit; only this report, `.gitignore`,
  `README.md`, `PLANS.md` and `CHANGELOG.md` are intended release-preparation changes.

## Automated verification

| Check | Actual local result |
| --- | --- |
| Backend Pytest | 327 passed, 5 existing PyMuPDF/SWIG warnings; 91.05 seconds |
| Ruff lint / format | Pass; 118 files already formatted |
| Strict mypy | Pass; 115 source files |
| Frontend Vitest | 126 passed, 19 files |
| Frontend ESLint / Prettier / TypeScript / production build | Pass |
| Extension Vitest | 280 passed, 24 files |
| Extension ESLint / Prettier / TypeScript / production build | Pass |
| Standalone POC TypeScript / build | Pass |
| Local / production Docker Compose | Both `config --quiet` pass with no private env loaded; production uses synthetic values and `/dev/null` env file |
| Production Docker builds / image inspection | Both pass with cached layers; both final images inspected as `linux/amd64` |
| Git whitespace | Starting branch diff and release changes pass `git diff --check` |

Non-blocking output: jsdom navigation diagnostic despite all frontend tests passing, Zod/Rollup
annotation warnings and existing frontend bundle larger than 500 kB. No runtime change justified.
No local manual, Chrome, Playwright or live YouTube testing performed. No existing media/database
records or homelab configuration touched. No containers started by this release preparation.

## GitHub Actions and acceptance gates

Existing `.github/workflows/ci.yml` Quality workflow reviewed: push/PR triggers, backend native
FFmpeg setup and checks/migrations, frontend and extension checks/builds, isolated Docker integration
and persistence checks. Both Compose services retain `linux/amd64`; integration asserts x86-64.
The user explicitly permits existing GitHub-hosted CI Playwright tests. Release preparation adds
FFmpeg installation to the integration runner, whose synthetic video tests need the native tool
independently of the backend job. Final PR/CI outcome is reported in the PR and completion report.

Manual browser acceptance belongs to the user. Merge requires all CI jobs passing and explicit
user confirmation of manual acceptance and merge approval. Historical production-release blockers
in `PHASE9_8_REPORT.md` (LAN/firewall acceptance, image/OS review, publication/pull access and
authorized deployment acceptance) remain future release gates, outside this merge-preparation scope.

## Decisions, changes and pending work

Initial PR Quality run `46572654901` passed backend/frontend/extension jobs but failed integration
(16 browser tests failed, 1 passed). Logs identify obsolete pre-9.5A login labels and tests navigating
protected pages without a session. Added a shared E2E page fixture that signs in through the actual
Secret key form and asserts Logout; updated seven suites to use it. Session-expiry assertions now
check the dedicated login redirect/form. No authentication code or test skips changed. Validation
uses local non-browser frontend checks and the authorized GitHub-hosted E2E rerun.

Second integration run `46573497728` passed 15 of 17 tests, exposing an obsolete processing-button
label and queued work left by the historical compatibility test. Updated the selector to the current
Start processing action and explicitly cancelled only that test's newly queued fixture job, retaining
queue assertions and preventing interference with later worker-claim tests.

Run `46573801629` reached synthetic media generation and exposed missing runner FFmpeg
(`spawnSync ffmpeg ENOENT`), with a subsequent active-lease readiness failure. Added explicit FFmpeg
installation to the existing integration job; no deployment/publishing job or new package added.

Files changed: `.gitignore`, `README.md`, `PLANS.md`, `CHANGELOG.md`; created this report.
CI correction also creates `frontend/e2e/fixtures.ts` and updates seven `frontend/e2e/*.spec.ts` files.
The existing `.github/workflows/ci.yml` integration job now installs its required native media tool.
Architecture/API/runtime changes: none. Dependencies added: none. Existing fallback branch and POC
preserved; no history rewritten. Required independent checks pass locally. GitHub CI must be verified
on the final PR head; report conflicts or confirmed blocking failures before merge.

Pending: GitHub Actions completion, user manual acceptance and explicit merge approval.
Stop before merging or beginning Phase 9.9.
