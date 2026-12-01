# Phase 9.9 — automated production deployment

Date: 2026-12-01, Asia/Kolkata. Scope: Phase 9.9 only.
Status: **Phase 9.9 complete**. Private-image update succeeded; final LAN checks passed.

## Implementation summary

Production pushes run reusable Quality checks, build only linux/amd64 backend/frontend images,
verify target runtime, scan OS/application dependencies, publish matching commit-labelled GHCR
digests, package the LAN-compatible Chrome extension, and deploy on a dedicated homelab runner.
Failed tests, builds, scans or package-visibility checks prevent deployment.

The deployment uses a persistent maintenance gate, conservative drain, stopped-writer full backup,
health/database/authentication/media verification and schema-aware rollback. Queue preference is
preserved. No development data was migrated, no source video was deleted by deployment, and no
unrelated homelab service was intentionally modified. Canvas fallback branch retained at `9f9240a`.

## Files created and modified

Created:
- `.github/actionlint.yaml`, `.github/workflows/production.yml`
- `backend/app/repositories/maintenance.py`
- `backend/app/infrastructure/deployment_maintenance.py`
- `backend/scripts/verify_native_runtime.py`
- `backend/tests/test_deployment_maintenance.py`
- `deploy/homelab_deploy.py`, `deploy/test_homelab_deploy.py`
- `deploy/install-runner.sh`, `deploy/runner-guard.sh`
- `docs/PHASE9_9_REPORT.md`

Modified:
- `.github/workflows/ci.yml`
- `backend/Dockerfile`, `frontend/Dockerfile`
- `backend/app/core/access.py`, `backend/app/main.py`, `backend/app/repositories/stream.py`
- `deploy/production.env.example`, `docs/HOMELAB.md`
- `README.md`, `PLANS.md`, `CHANGELOG.md`

## Architecture and dependency decisions

- Retain modular monolith, SQLite/media root, existing APIs and external Docker volume.
- Maintenance uses existing app_settings storage; no migration or public management endpoint.
  Claims see the durable gate inside existing serialized transactions. Administrator writes stop;
  installation transfers and native processing can finish. A second offline check precedes backup.
- Serialize GitHub releases and host execution. Deploy digest-bound matching pairs, never build on
  homelab. Only the LAN-bound proxy publishes a port; backend has no host port.
- Stop/verify rollback when Alembic revision or actual SQLite schema changed. Preserve live data;
  restore only to new isolated storage after review. No automatic database overwrite or downgrade.
- Python 3.12 base moves to supported Debian Trixie with security updates; remove build-only uv/uvx
  from runtime. Nginx 1.30 uses patched Alpine packages with unused pinned modules removed. Keep
  backend UID 10001 and proxy UID 101.
- Runtime Python/npm dependencies added: **none**. CI adds official Docker build/login and artifact
  actions plus commit-pinned Trivy for image scanning. Host orchestration uses Python standard library.

## Actual tests and checks

| Check | Actual result |
| --- | --- |
| Backend Pytest | 338 passed; five existing PyMuPDF/SWIG deprecation warnings |
| Frontend Vitest | 126 passed; lint, formatting, TypeScript and production build pass |
| Extension Vitest | 280 passed; lint, formatting, TypeScript and production build pass |
| GitHub-hosted Playwright | 17 source-service + 17 Docker tests pass |
| Host deployment regression | Five tests pass, including healthy/unhealthy compatible rollback subcases, incompatible-schema refusal, drain abort and runner-guard rejection |
| Target-image synthetic native pipeline | Non-root video generation, full decode, JPEG extraction and verified PDF pass on AMD64 |
| Target-image recovery drill | Synthetic SQLite/PDF/config backup and isolated restore pass; restored row and PDF hash match |
| Backend Ruff / format / strict mypy | Pass; native smoke script explicitly type-checked |
| Deployment Ruff / format / strict mypy | Pass |
| Shell syntax / actionlint 1.7.12 / Git whitespace | Pass |
| First and private replacement Production runs | All quality, build, scan, extension, release and deployment jobs pass |
| Actual production update | Full offline backup/verification, retained-media verification and maintenance release passed |
| LAN HTTP acceptance | Health/ready 200; protected queue 401 without authentication; hostile Host 400 |
| Login/CSRF/logout and DB integrity | Passed inside deployment workflow |

No local manual browser tests, Chrome extension operation or live YouTube acquisition was performed.
Hosted automated Playwright is the explicitly permitted exception.

## Production state and acceptance

- URL: **http://192.168.0.100:8080**; trusted subnet **192.168.0.0/24**.
- Main/production promotion `0d0df04673fb9bda07ac401662bda26d7428a750` passed Quality #47.
- First Production run: https://github.com/soumyabiswas250498/ytLecture2slide/actions/runs/46595840646 — success.
- Private-image correction PR #4 passed Quality #50; merged at
  `1e4a8933c470b30ace640efc6306e954691a8609`. Main Quality #51 passed before protected promotion.
- Private replacement run: https://github.com/soumyabiswas250498/ytLecture2slide/actions/runs/46598815241 — **all nine jobs succeeded**, including the verified full pre-update backup and deployment. First attempt failed closed on public visibility; explicit package changes resolved the blocker, and anonymous pulls now return HTTP 401.
- Private backend: `ghcr.io/soumyabiswas250498/ytlecture2slide-production-backend@sha256:718aaf376664ed5df79d77f08ea3a8ea414279a29df5220d69e81e1a02570a9a`.
- Private frontend: `ghcr.io/soumyabiswas250498/ytlecture2slide-production-frontend@sha256:4ec9aaa1301c41aa6036874e87e49cd95ed143f6ee902da0a278e191e7ea241f`.
- Extension version 0.3.0: [workflow artifact](https://github.com/soumyabiswas250498/ytLecture2slide/actions/runs/46598815241/artifacts/15462829479), named `production-extension-1e4a8933c470b30ace640efc6306e954691a8609`.
- Runner: `ytlecture2slide-homelab`, ID 21, version 2.338.2, Linux X64, label
  `ytlecture2slide-production`; observed online and idle after successful deployment. Dedicated `ytlecture-runner`, UID 996/GID 985.
- Systemd service: `actions.runner.soumyabiswas250498-ytLecture2slide.ytlecture2slide-homelab.service`,
  active and enabled at boot. Root-owned hook accepts only production push / exact production.yml /
  deploy job. Installed guard rejects PR context. Docker-group host-root implications explicitly approved.
- Application directory: `/opt/ytlecture2slide`; current release selected through `current` symlink.
- Private configuration: `/opt/ytlecture2slide/production.env`, mode 600, runner-owned. Fresh random
  64-character administrator secret generated directly to that file, never printed or committed.
- Storage: external Docker volume `ytlecture2slide-production-data`; database/media under `/data`
  inside backend. No volume replacement or deletion.
- Backups: `/opt/ytlecture2slide/backups`; initial private configuration snapshot hash verified.
  The private-image update actually drained/stopped writers, created and verified a complete
  predeploy database/media/configuration bundle, and verified retained media against the bundle
  before ending maintenance. Initial queue preference was preserved.
- Branch ruleset 28448931 prevents deletion/non-fast-forward updates and requires four Quality
  contexts, with no bypass actors. Production environment allows production branch only.
- Revalidated AMD64 host, LAN IP, port availability and disk capacity; UFW inactive, Docker-managed
  firewall rules present and DOCKER-USER empty. No firewall/router forwarding changes.

## Known limitations and accepted risks

- Explicit trusted-LAN HTTP approved by user: credentials/session/pairing traffic lack transport
  encryption. No public listener, forwarding or tunnel was configured by this task. Router policy
  and access from a second physical subnet were not independently tested.
- User explicitly approved documented distribution-unfixed high/critical image findings on
  2026-12-01. Full scan reports remain artifacts; every fixable high/critical finding blocks
  publication. Local updated backend scan: 383 high / 10 critical package/CVE entries, zero fixable;
  nine critical entries share FFmpeg CVE-2026-135736, another concerns libxml2 CVE-2026-6653.
  Updated frontend local scan: zero high/critical. Counts are not distinct vulnerabilities and can
  change with the vulnerability database. This is not a vulnerability-free release.
- Original code-only GHCR packages were anonymously pullable. User requested replacement private
  names; both replacements now show Private, the workflow verified private metadata, and anonymous
  pulls were denied. Original public packages are retained without deletion. Production configuration/secrets were
  never included in either image family.
- Fresh installation starts without development records/media. Discovery requires its separately
  configured private YouTube API key. Browser extension installation/update and live acquisition
  are user-operated.
- Backups have no automatic deletion policy; monitor disk and manage reviewed retention. A
  schema-changing failed update requires isolated recovery and reconciliation of newer user data.
- Service startup at boot is enabled; no disruptive homelab reboot was performed as a test.
- Rollback failure scenarios were exercised by regression tests; isolated restoration used synthetic
  data. No deliberately failed production release or live database restoration was forced.
- Final documentation is committed on main after the tested deployed revision; production remains
  at the exact verified application/workflow commit listed above.

## Acceptance criteria and pending work

All assigned Phase 9.9 deliverables are satisfied: protected production branch, production-only
Quality/build/scan/publish/extension/deploy workflow, private AMD64 digest pair, persistent guarded
runner, healthy LAN application, verified update backup and safe rollback/recovery mechanism,
versioned extension artifact, and operating/troubleshooting documentation. No runtime dependencies
were added; architecture and public API contracts are preserved.

No implementation work remains in this phase. User-operated extension installation/update and
optional private YouTube API-key configuration remain operational steps. Continue monitoring
distribution security fixes and backup disk use. No later phase was started or authorized.
