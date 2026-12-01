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
- Host deployment unit checks: four passed before subsequent rollback-verification additions;
  final rerun pending.
- Backend Ruff lint/format pass (121 files); strict mypy pass (118 source files).
- Deployment Ruff and strict mypy pass; shell syntax checks pass.
- actionlint 1.7.12: pass with declared dedicated runner label.
- GitHub CI, image scans/builds/publication, runner service, backup/rollback drill and production
  HTTP acceptance: pending. No local browser testing, Chrome extension operation or live YouTube.

## Homelab observations and acceptance status

ShellHub administration only. Confirmed x86_64, LAN `192.168.0.100/24`, port 8080 free, root available
47 GiB, external drive available 651 GiB. Existing fourteen containers running; none changed.
Privileged inspection: UFW inactive, Docker-managed nftables forwarding rules present, DOCKER-USER
empty. No firewall rules changed. Planned origin `http://192.168.0.100:8080`; actual health unverified.
Dedicated directories `/opt/ytlecture-runner` and `/opt/ytlecture2slide` absent before provisioning.
Router forwarding remains outside host inspection; only private interface publication and Nginx
CIDR restrictions will be used. HTTP opt-in exposes credentials to trusted-LAN interception.

## Pending work and limitations

Finish CI validation, provision and verify runner, configure production controls, merge CI/CD PR
only after CI succeeds, then create production from verified main. Verify complete first deployment,
record actual image digests, artifact/run URLs, service/storage status and backup/rollback drill.
Retain reports and failed storage on any failure. Phase 9.9 is not complete until actual deployment
acceptance. No later phase authorized.
