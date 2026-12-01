# Phase 9.8 — verification and homelab deployment preparation

Date: 2026-12-01 (Asia/Kolkata). Scope: Phase 9.8 only. Production target **linux/amd64**.
Status: local implementation and automated regression delivered; release/deployment acceptance
remains pending the blockers below. No homelab deployment or configuration changes, live YouTube
acquisition, extension/browser testing, commit, push, merge, GHCR publication or Phase 9.9 work.
Chrome was used exclusively for the authorized read-only ShellHub terminal inspection.

## Implementation summary and audit

Reviewed architecture/requirements, Phase 9.1–9.7 reports, runtime startup/security/configuration,
stream orchestration/upload/processing, storage/native execution, repositories, Docker/CI and
regression coverage. Preserved pre-existing uncommitted Phase 9.7/upload-limit changes. No changes
to acquisition, SABR/QUIC, OPFS behavior, API contracts, migrations, user data or credentials.

| Area | Finding and action |
| --- | --- |
| Architecture | Modular monolith boundaries retained. Routes delegate to services; repositories serialize SQLite state; native processing and integrations remain infrastructure. No new service/dependency. |
| Code quality/dead code | Ruff/strict mypy/ESLint clean. Phase 9.7 retirement retained. Historical records/helpers and standalone POC still serve compatibility/reference purposes; no speculative removal/refactor. |
| Error handling | Stream/native failures preserve recoverable source, report errors and avoid false completion. Existing broad library cleanup/rethrow/fallback boundaries reviewed; no broad exception handling added to the backup tool. |
| Authentication | Deny-by-default APIs, separate installation authority, durable admin sessions, CSRF, trusted hosts and protected artifacts retained; synthetic tests and target-runtime smoke verify these boundaries. |
| Worker orchestration | Leases/generations/ownership, transaction serialization and persistent inode locks retained; four-worker isolation, retries, duplicate claims and readiness windows covered offline. |
| Resources | Incremental transfer, bounded diagnostics/logging, disk floors, capacity limits and cancellable native children retained. No unmeasured optimization or memory-performance claim. |
| Data/recovery | Existing SQLite WAL/FULL durability, transactions, atomic media publication and receipt-first recovery preserved. Migration upgrade/check and full base round trip tested only on isolated storage. |
| CI defects | Backend tests need native FFmpeg; production Compose requires admin credentials; historical Docker E2E needs seeding. Added missing setup, isolated fixture secret and fixture-copy/seed step. Removed ARM integration matrix; added actual x86-64 assertion. Existing Quality workflow only, no publishing/deployment job. |
| ARM developer → AMD64 production | Both Compose files explicitly select linux/amd64. Locked Python dependencies install successfully in target image; both native media tools execute. First emulated frontend esbuild crashed with `fatal error: found pointer to free object`; corrected static-asset build stage to use BUILDPLATFORM while final runtime remains AMD64. |
| LAN health access | Negative test showed Nginx `return` bypasses access checks on health responses. Production health now serves the built index through the static handler so the CIDR access phase runs; no sensitive response is available outside the allowlist. |
| Non-root proxy | Runtime smoke found template rendering permission denied on root-owned copied Nginx config. COPY now assigns UID/GID 101, preserving non-root runtime and allowing LAN template rendering. Retest passes. |
| Backup integrity | Added offline full-storage/config bundle with consistent SQLite backup, hashes/integrity checks and isolated-only restore. WAL snapshot regression exposed verifier-created sidecars; snapshot journal mode and immutable read-only verification corrected before delivery. |
| Documentation/config | Added pull-only production Compose and environment template, LAN gate, drain/backup/restore/rollback/CI requirements. Corrected obsolete `/docs` reference and worker-tab operating instructions. Added production secret/backup/media ignore rules. |

Audit confidence is bounded by automated fixtures and source review; this is not a guarantee against
all defects. Older compatibility modules contain defensive fallback patterns; changing those without
a demonstrated operational defect was outside the confirmed-defect-only scope.

## Files created and modified in this phase

Created:

- `compose.production.yml`
- `deploy/production.env.example`
- `deploy/nginx-lan.conf.template`
- `backend/app/infrastructure/deployment_backup.py`
- `backend/tests/test_deployment_backup.py`
- `docs/HOMELAB.md`
- `docs/PHASE9_8_REPORT.md`

Modified:

- `.github/workflows/ci.yml`
- `.gitignore`
- `backend/Dockerfile`
- `frontend/Dockerfile`
- `docker-compose.yml` (platform fields only in this phase)
- `README.md`, `ARCHITECTURE.md`, `REQUIREMENTS.md`, `PLANS.md`, `CHANGELOG.md`
- `docs/OPERATIONS.md`

All other starting modifications/deletions/untracked Phase 9.7 files remain user work. Nothing staged. Local verification used only the separately named
`ytlecture2slide-phase98-isolated` project, loopback port 18098 and synthetic external volume
`ytlecture2slide-phase98-isolated-data`. Verification containers/network were removed afterward;
the external synthetic volume and separately tagged test images are retained for review.

## Architectural decisions and dependencies

- Keep one backend process and the existing SQLite/media root. Production uses an explicitly named
  **external** volume so routine image updates cannot silently create fresh empty storage.
- Separate pull-only production configuration from source builds. Environment selects GHCR image
  references and exact LAN interface/CIDR/hosts. Only Nginx is published; backend uses a dedicated
  unexposed bridge, with outbound metadata connectivity preserved.
- Nginx enforces source CIDR without trusting client forwarding headers. Health probes remain on
  loopback. HTTP requires the existing explicit LAN opt-in; TLS provisioning remains manual.
- Offline coordinated maintenance is the backup boundary. Queue pause alone does not drain native
  processing; use the documented worker/processing drain and stop all application writers.
- Bundle creation and restore publish only after verification; existing restore destinations are
  refused. Full media is copied incrementally. No archive extraction or new backup service.
- **Dependencies added: none.** `pip-audit` was run in a temporary uv tool environment, not added to
  project manifests/lockfiles or runtime images. The backup CLI uses the standard library.
- Native builder architecture for frontend tooling does not produce an ARM64 production image:
  only static assets cross into the AMD64 final Nginx stage. No multi-architecture publication.

## Automated regression and actual results

Commands used existing environments/locked dependencies; uv cache redirected to `/tmp` to respect
workspace permissions. Initial npm audit DNS failures were retried successfully with network access.

| Check | Actual result |
| --- | --- |
| Backend full Pytest baseline | 323 passed, 5 PyMuPDF/SWIG deprecation warnings; 90.06 s |
| Final full backend Pytest including backup tests | **327 passed**, 5 warnings; 98.44 s |
| New backup regression tests | **4 passed**: WAL round trip/private permissions, corruption rejection, unsafe/existing path/link rejection, invalid SQLite no-publication |
| Backend Ruff lint / format | Pass; **118 files** formatted |
| Backend strict mypy | Pass; **115 source files** |
| Frontend Vitest | **126 passed / 19 files** |
| Frontend ESLint / Prettier / TypeScript / production build | Pass |
| Extension Vitest | **280 passed / 24 files** |
| Extension ESLint / Prettier / TypeScript / production build | Pass |
| npm vulnerability audits | Frontend **0**, extension **0** known advisories, including development dependencies |
| Python pip-audit | **40 installed packages**, **0** known vulnerable packages |
| Alembic isolated upgrade → check/current → downgrade base → upgrade → check | Pass; single head **c4d5e6f7a8b9**, no schema drift |
| Local and production Compose validation | Pass, `config --quiet`; production validation uses test-only environment |
| AMD64 image builds and image inspection | Both pass, **linux/amd64**; frontend emulation crash corrected as described above |
| Production Compose local smoke | Both healthy, backend non-root UID 10001, proxy UID 101; backend has no published port, proxy bound only to test loopback port 18098 |
| Native AMD64 complete pipeline | Pass: synthetic MP4 → paired worker complete upload → FFprobe/FFmpeg → JPEGs → verified multi-page PDF → source deletion only after verified PDF |
| Target proxy auth smoke | Pass: unauthenticated 401, administrator login, cookie reads, missing CSRF 403, accepted-origin mutation, hostile-origin 403, logout 401 |
| Container recreation persistence | Pass: generated PDF SHA-256 unchanged after both containers recreated; existing database/volume retained |
| LAN gate negative/spoofed-header checks | Pass: disallowed source gets 403 for dashboard, health and ready API, including spoofed X-Forwarded-For; local health probe remains healthy |
| Target-runtime offline backup/restore drill | Pass on AMD64: stopped isolated writers, SQLite/media/private config bundle, integrity/hash checks, new-directory restore, installation/job counts and PDF hash preserved |
| Git whitespace / ignored secrets/data/builds | Pass |
| Playwright E2E / Chrome extension automation | **Not run** under this phase's browser restriction; manual browser testing assigned to user |
| Image OS vulnerability scan | Not performed; package audits above do not establish absence of OS/native-package vulnerabilities |

The complete backend suite covers MP4/WebM synthetic pipelines, screenshot/PDF regeneration,
historical PDF access/archive recovery, administrator sessions/CSRF, pairing/revocation, worker
ownership/generations/isolation, upload retry/crash receipts, processing restart and cleanup integrity.
Frontend/extension unit suites run without browser or live upstream services. No live acquisition
or Chrome memory/throughput result is claimed. Vite's existing >500 kB bundle warning and Zod
annotation warnings remain non-blocking; no bundle redesign in this phase.

## Homelab inspection — read-only ShellHub

Used the already authenticated terminal at `https://cloud.shellhub.io/devices`. Browser access host
was unavailable; native Chrome UI selected only the existing ShellHub tab. No credentials requested,
entered or logged. Commands only read inventory and performed unauthenticated outbound HTTP probes.

| Item | Observed result |
| --- | --- |
| OS / architecture | Ubuntu **24.04.5 LTS**, **x86_64**; Docker info agrees |
| CPU | Intel Core **i5-8400T @ 1.70 GHz**, one socket, **6 cores / 6 threads**, reported max 3.3 GHz |
| RAM / swap | **15 GiB** total, approximately **12 GiB available**, 2.6 GiB used; 4 GiB swap |
| Root filesystem | 98 GiB, 47 GiB used, **47 GiB available**, 50% used; Docker path on same filesystem |
| Other storage | `/mnt/WdExtDrive`: 916 GiB, 219 GiB used, **651 GiB available**; `/boot`: 2 GiB, 1.6 GiB available; EFI 1.1 GiB |
| Docker | **29.9.1**, build `dfc520d` |
| Compose | **v5.6.0** |
| LAN | `enp2s0`: **192.168.0.100/24**, DHCP; reserve/recheck before deployment |
| Docker interfaces | docker0 172.17.0.1/16 and bridges in 172.18–172.23.0.0/16 |
| Proposed port | **8080 free** at inspection; not reserved by this work |
| Existing TCP listeners | 22, 53 (loopback DNS), 139, 445, 3000 (LAN-bound), 3001, 8000, 8081, 8082, 8085, 8090, 8888, 9000, 27017 (LAN-bound), 45876 (wildcard IPv6) |
| UDP listeners | Loopback 53, interface DHCPv4 68 and link-local DHCPv6 546; Docker Samba mapping advertises UDP 137–138 |
| Firewall | `ufw` systemd unit active, `/etc/ufw/ufw.conf` says **ENABLED=no**; firewalld inactive. `sudo -n ufw status` and `sudo -n nft list ruleset` require password. Actual privileged rules/router policy **unverified**. No escalation attempted on server. |
| Reverse proxy inventory | Host systemd nginx/apache2/caddy/traefik inactive; `apache2` and `haproxy` processes visible in host process list (potential container processes). Existing HAProxy private relay is unrelated and not reused. No listener 80/443 observed. |
| Outbound GitHub | HTTPS HEAD **HTTP/2 200** |
| Outbound GHCR | HEAD `/v2/` returned 405; proper unauthenticated GET returned **401**, expected registry auth boundary. Connectivity verified; private package pull authorization not tested. |

Fourteen running containers:

| Container | Image family / published port |
| --- | --- |
| shellhub | shellhubio/agent:v0.32.0 |
| solvemcq-app | existing GHCR practice-mcq; LAN 3000 |
| solvemcq-private-relay | haproxy:3.2.26-alpine; LAN 27017 |
| beszel | henrygd/beszel; 8090 |
| solvemcq-mongodb | mongo:8.0.34; no host port |
| vaultwarden | vaultwarden/server:latest; 8085 |
| postgres-main | postgres:16-alpine; no host port |
| stirling-pdf | stirling-pdf:latest; 8082 |
| code-server | codercom/code-server:latest; 8081 |
| samba-server | elswork/samba; 139/445, UDP 137–138 |
| nextcloud-app-1 | nextcloud:latest; 8888 |
| nextcloud-db-1 | mariadb:10.11; no host port |
| uptime-kuma | louislam/uptime-kuma:1; 3001 |
| portainer | portainer/portainer-ce; 8000/9000 |

Nine existing networks: `bridge`, `host`, `none`, `nextcloud_default`, `nextcloud_nextcloudnet`,
`samba-docker_default`, `shared-postgres`, `solvemcq_default`, `vaultwarden_default`.

Seventeen local volumes: `FileBrowser`, `aria-ng_aria2-config`, `beszel_data`, `filebrowser_config`,
`filebrowser_data`, `filebrowser_database`, `netdata_netdatacache`, `netdata_netdataconfig`,
`netdata_netdatalib`, `nextcloud_db`, `nextcloud_nextcloud`, `palmr_palmr_data`, `portainer_data`,
`uptime-kuma`, and three Docker-generated hash-named volumes. Contents were not read.
No containers, networks, volumes, ports, services or firewall configuration were changed on homelab.

## Acceptance status, limitations and pending work

| Acceptance area | Status |
| --- | --- |
| AMD64-only production configuration/dependencies | Implemented; both actual AMD64 images built and executed locally |
| Final source audit and applicable non-browser regression | Passed within documented scope |
| Read-only server capacity/network/service inspection | Collected; privileged firewall rules remain unavailable |
| Versioned GHCR pull-only Compose and environment configuration | Prepared and validated using local test image references |
| LAN-only Nginx boundary, private backend, persistence, health/logs/restarts | Implemented; local container checks, real-server network acceptance pending |
| Verified backup/media/configuration restoration | Implemented and regression-tested; target-runtime drill recorded above |
| GHCR publication / self-hosted deployment workflow | Requirements prepared only; Phase 9.9 not implemented |
| Production/manual browser acceptance | Pending user, explicitly not automated in this phase |

Proposed initial release **v0.1.0** matches existing package versions. No version/tag change.
Remaining release blockers:

1. User manual browser/extension acceptance, including authorized live video-to-PDF, historical
   access/regeneration, restart/retry, private LAN pairing and measured OPFS/multi-worker limits.
2. Privileged read-only firewall/router review and real LAN allow/deny validation. Confirm stable
   server IP, trusted subnet, storage location/capacity, HTTP opt-in or manually provisioned TLS.
3. Approved GHCR namespace/production branch, published immutable AMD64 image pair and pull access.
   CI changes have been reviewed locally but not executed on GitHub (no push authorized).
4. Native OS/image vulnerability review before release; npm/Python audits are point-in-time only.
5. Actual homelab installation, backup/restore drill and health/auth checks require deployment
   authorization; local emulation results do not prove homelab throughput or network behavior.

The standalone `stream-download-poc/` remains outside production contexts; keep it and the fallback
branch until final live acceptance. No removal/reset/branch switch was performed. Do not start
Phase 9.9 or change the server without explicit user approval.
