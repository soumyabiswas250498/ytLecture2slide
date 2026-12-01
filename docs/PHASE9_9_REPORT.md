# Phase 9.9 — automated production deployment

Date: 2026-12-01 (Asia/Kolkata). **In progress; deployment acceptance not yet established.**

## Implementation summary

Approved PR #1 merged with a merge commit, after latest head `35713b92e60fdab1ae882d5284ab307421ef3be1`
passed Quality run #38, https://github.com/soumyabiswas250498/ytLecture2slide/actions/runs/46574147014.
Merge commit `56f8b373b2892358677d86526b15589a307ef68a`. Created `feature/homelab-cicd` from
updated main. Canvas fallback `feature/chrome-extension-capture` retained at `9f9240a`.

Production workflow triggers only on production pushes, reuses Quality, scans AMD64 images before
publication, records GHCR digests, builds the LAN extension ZIP, and dispatches a matching release
manifest to the dedicated deployment runner. Host deployment serializes with flock, pulls images,
validates architecture/revision, gates new assignments and administrator writes, drains existing
work, stops writers, creates/verifies full database/media/configuration backup, recreates containers,
and checks health, database integrity, authentication/CSRF and retained educational artifact hashes.
Queue-running preference is never overwritten; clearing maintenance restores its effect.

Rollback compares both Alembic revisions and actual SQLite schema. An incompatible migration
leaves services stopped and data intact for verified isolated recovery. No automatic database restore.
Failed first deployments preserve new storage and stop services. No prune or volume deletion.

## Files created and modified

Created: `.github/workflows/production.yml`, `.github/actionlint.yaml`,
`deploy/homelab_deploy.py`, `deploy/test_homelab_deploy.py`, `deploy/install-runner.sh`,
`deploy/runner-guard.sh`, `backend/app/repositories/maintenance.py`,
`backend/app/infrastructure/deployment_maintenance.py`,
`backend/tests/test_deployment_maintenance.py`, this report.

Modified: `.github/workflows/ci.yml`, `backend/app/core/access.py`,
`backend/app/repositories/stream.py`, `backend/app/main.py`, deployment environment example,
README, HOMELAB, PLANS and CHANGELOG.

## Architecture and dependencies

No new runtime dependency, service, API endpoint or schema migration. Maintenance state uses existing
app_settings storage. Existing stream transaction serializes gate activation with claims. Worker
polling/reports/uploads and backend processing remain available while draining. Read APIs may still
perform existing recovery; stopping all writers and checking drain again precedes backup.
Host deployment uses Python's standard library. GitHub adds Docker build/login, Trivy image scanning,
and artifact actions; runner installer verifies official AMD64 runner tarball checksum. Docker group
access is root-equivalent. User explicitly approved dedicated runner Docker access and authenticated
sudo in ShellHub. Public-repository runner is restricted by a root-owned pre-job guard plus protected
production workflow/branch; runner labels alone are not security controls.

## Actual verification

- Backend full Pytest: **338 passed**, five existing PyMuPDF/SWIG warnings, 89.22 seconds.
- Maintenance/access subset: **18 passed**.
- Host deployment unit checks: **4 passed**, including incompatible-schema refusal and drain failure.
- Backend Ruff lint/format pass (121 files); strict mypy pass (118 source files).
- Deployment Ruff and strict mypy pass; shell syntax checks pass.
- actionlint 1.7.12: pass with declared dedicated runner label.
- CI/CD PR: https://github.com/soumyabiswas250498/ytLecture2slide/pull/2; Quality run
  #43 passed all four jobs. PR #2 merged at `1cc23780fc335c335854154d492f46317705eae4`;
  merged-main Quality #44 also passed. Image scans/builds/publication, backup/rollback drill and production HTTP
  acceptance remain pending. No local browser testing, Chrome extension operation or live YouTube.

## Homelab observations and acceptance status

ShellHub administration only. Confirmed x86_64, LAN `192.168.0.100/24`, port 8080 free, root available
47 GiB, external drive available 651 GiB. Existing fourteen containers running; none changed.
Privileged inspection: UFW inactive, Docker-managed nftables forwarding rules present, DOCKER-USER
empty. No firewall rules changed. Planned origin `http://192.168.0.100:8080`; actual health unverified.
Dedicated runner **2.338.2**, GitHub runner ID **21**, `ytlecture2slide-homelab`: **online/idle**.
Systemd service `actions.runner.soumyabiswas250498-ytLecture2slide.ytlecture2slide-homelab.service`
active and enabled at boot. Dedicated account `ytlecture-runner`, UID **996**, GID **985**; Docker access
verified. Root-owned guard (755) accepts exact trusted production context and rejects PR context.
`/opt/ytlecture2slide/production.env` generated fresh, owned by runner, mode **600**; secret not printed.
Fresh external volume `ytlecture2slide-production-data` created. Initial private configuration backup
hash verified in `/opt/ytlecture2slide/backups/initial-configuration`; backup parent runner-owned.
User explicitly approved LAN HTTP at this address and both server/extension HTTP opt-ins.
Actions variables saved; production environment only allows production branch. Active ruleset
**28448931** prevents deletion/non-fast-forward updates and requires four GitHub Actions Quality
contexts, with no bypass actors. Branch creation remains allowed for the verified first release.
Temporary short-lived registration token transferred encrypted; bootstrap credentials removed.
Router forwarding remains outside host inspection; only private interface publication and Nginx
CIDR restrictions will be used. HTTP opt-in exposes credentials to trusted-LAN interception.

## Pending work and limitations

Finish image security remediation and its CI validation, then create production from verified main. Verify complete first deployment,
record actual image digests, artifact/run URLs, service/storage status and backup/rollback drill.
Retain reports and failed storage on any failure. Phase 9.9 is not complete until actual deployment
acceptance. No later phase authorized.

## Confirmed image-security findings and authorized policy

Local socket-free Trivy 0.70.0 scans of isolated pre-release images found backend Bookworm
**465 high / 19 critical** and frontend Nginx 1.28 **89 high / 9 critical** entries. Counts are
package/CVE entries, not distinct vulnerabilities. Scans use the live vulnerability database.
Backend remediation switches the supported Python 3.12 base to Debian Trixie, applies distribution
updates and removes build-only uv/uvx from runtime. Rebuilt AMD64 backend: **383 high / 10 critical,
zero with an available fix**. Nine critical entries share FFmpeg CVE-2026-135736; libxml2
CVE-2026-6653 is also critical/unfixed. Debian tracks these without a current Trixie fix.
User explicitly approved trusted-LAN deployment with documented distribution-unfixed risks,
full scan artifacts, and blocking every fixable high/critical finding. This acceptance does not
establish that unfixed findings are safe or unreachable.

Frontend package upgrades exposed vendor exact-version pins. Remove unused geoip/image-filter/njs/
xslt modules, move to supported Nginx 1.30 and unpin nginx so Alpine supplies available security
patches; retain non-root UID 101 and the prepared proxy configuration. Final isolated frontend
scan: **zero high/critical findings**; standalone nginx configuration test passes with an isolated
backend hostname mapping. The mapping is only for the build-time check; Compose supplies real DNS.
Both images build only AMD64. New synthetic native smoke runs inside the actual non-root image:
MP4 generation → full NativeVideo decode → native JPEG → verified one-page PyMuPDF output.
It preserves its source until test verification and uses only an isolated temporary directory.

Sources: https://security-tracker.debian.org/tracker/CVE-2026-135736 ;
https://security-tracker.debian.org/tracker/CVE-2026-6653 ;
https://nginx.org/en/security_advisories.html .

## First production deployment and private-package correction

Verified main `0d0df04673fb9bda07ac401662bda26d7428a750` passed Quality #47
(https://github.com/soumyabiswas250498/ytLecture2slide/actions/runs/46595246502).
Created protected production from that exact commit. First Production run **46595840646**
(https://github.com/soumyabiswas250498/ytLecture2slide/actions/runs/46595840646) succeeded:
all quality jobs, both AMD64 image builds/runtime checks/scans, extension packaging, matched-pair
release and self-hosted deployment. LAN `/healthz` independently returned **200**.

First image digests:
- Backend `ghcr.io/soumyabiswas250498/ytlecture2slide-backend@sha256:0c13ddaa2412726fe5ca16e1478df2745abc47ab0871702aba2c33de902f36fe`.
- Frontend `ghcr.io/soumyabiswas250498/ytlecture2slide-frontend@sha256:f495350914ca8b1cd69215fa4af762a5538678dfc07e9242648c3e2faee37264`.

Anonymous registry verification fetched actual matching OCI manifests for both packages: these
packages are publicly pullable, contrary to the intended private configuration. No production
environment/secrets are present in the images. The account API credential lacks package-read scope
(403), so do not claim package administrative metadata was verified. User chose **new private
package names**. Publication now targets `ytlecture2slide-production-backend` and
`ytlecture2slide-production-frontend`; image job checks private visibility using its job-scoped
packages token before issuing a deployment manifest. Existing public packages are not deleted.
Private replacement release and full pre-update backup/recovery acceptance remain pending.
