# Homelab deployment and disaster recovery

Phase 9.8 prepares these files; **deployment and Phase 9.9 CI/CD remain unapproved**.
Do not run server-mutating commands below until deployment is authorized.
Inspection evidence and remaining blockers: [Phase 9.8 report](PHASE9_8_REPORT.md).

## Target and images

Production is **linux/amd64 only**. Apple Silicon is the development host; native macOS development
can remain ARM64. Both Compose files select AMD64 containers. Do not add an ARM64 publication matrix.
Backend uses Debian's native AMD64 FFmpeg/FFprobe and locked Python dependencies, including the
PyMuPDF x86-64 wheel. Both images run as non-root and inherit Dockerfile health checks. Nginx's rendered configuration
is owned by UID 101, allowing its non-root template entrypoint to write the LAN configuration.

For local validation, use separately tagged images; these commands do not publish:

```sh
docker buildx build --platform linux/amd64 --load -t ytlecture2slide-backend:verification backend
docker buildx build --platform linux/amd64 --load -t ytlecture2slide-frontend:verification frontend
```

On an ARM64 builder these execute through AMD64 emulation, so timings are not server benchmarks.
Use [Docker's platform selection guidance](https://docs.docker.com/build/building/multi-platform/).
Keep secrets outside build contexts; no runtime `.env` is copied into either image.

## Deployment files and LAN configuration

Use `compose.production.yml` alone, without merging the source-build Compose file. It has **no build
sections** and requires full image references, an existing data volume and an absolute environment
file path. Copy the Compose file and `deploy/nginx-lan.conf.template` together, retaining relative
layout. Copy `deploy/production.env.example` outside Git as a mode-600 `production.env`, then set:

- `APP_ENV_FILE`: absolute path to that same private file; used both for Compose interpolation and
  backend configuration. Always pass it with `--env-file`, including commands issued by a runner.
- `BACKEND_IMAGE`, `FRONTEND_IMAGE`: matching GHCR `sha-<full-commit>` tags or digest references.
  Never routinely deploy `latest`; record both current and previous compatible digests privately.
- `APPLICATION_DATA_VOLUME`: exact existing volume name. Initial install may create a named volume
  after approval. Upgrades must retain it; never run `down -v` or a volume prune.
- `FRONTEND_BIND_ADDRESS`: private IPv4 address on the server's trusted LAN interface. Inspection
  found `192.168.0.100/24`; reserve that DHCP address before deployment. Do not bind `0.0.0.0` or `::`.
- `FRONTEND_PORT`: 8080 was free at inspection; recheck before deployment.
- `TRUSTED_LAN_CIDR`: actual trusted IPv4 subnet, for example the inspected `192.168.0.0/24`.
  Nginx allows this subnet and its own loopback health probes, then denies all other client addresses.
- `TRUSTED_HOSTS`: JSON array including `127.0.0.1`, `localhost`, `backend`, and the exact server
  address/hostname used by clients. Loopback must remain for backend readiness probes.
- `CAPTURE_ADMIN_TOKEN`: preserve the existing secret when moving data. For a new installation,
  generate a private random value of at least 32 characters; never print it or place it in shell history.
- `YOUTUBE_API_KEY`: existing optional private metadata key. No new video acquisition integration.

The delivered proxy listens on HTTP. Set `AUTH_ALLOW_LAN_HTTP=true` only for the explicitly trusted
LAN deployment. HTTP permits interception of secrets and sessions by LAN peers. For HTTPS, follow
README's certificate/listener instructions and keep this option false; certificate provisioning is
manual and was not performed here. Access control, CSRF, installation scopes and host checks remain.

Only Nginx publishes a port. The backend joins a dedicated bridge with outbound connectivity for
metadata and no host port. Do not attach unrelated services to this bridge. Nginx ignores supplied
forwarding headers and sets its own scheme/client address. Do not place another proxy in front
without reviewing the CIDR gate and trusted-proxy handling. Do not mount media into Nginx.

UFW's service was active but its configuration read `ENABLED=no`; privileged rule inspection was
unavailable. Firewall readiness is unresolved. Docker port publication can bypass UFW's normal
rules; review [Docker's firewall guidance](https://docs.docker.com/engine/network/packet-filtering-firewalls/)
before deployment. Keep router forwarding, public tunnels and public access disabled. Verify allowed
LAN access and rejected access from another subnet using the real server network after approval.

For a private-IPv4 HTTP extension build, use `CAPTURE_ALLOW_LAN_HTTP=true`,
`CAPTURE_BACKEND_ORIGIN=http://<server-private-ip>:<port>` and, if needed,
`CAPTURE_DASHBOARD_ORIGIN` when building in `extension/`. Reload the existing unpacked installation
manually; preserve pairing and preferences. Browser testing belongs to the user.

## Drain, backup, upgrade and health checks

These are future operator steps, not instructions to deploy during Phase 9.8.

1. Pause the acquisition queue in Processing Jobs to prevent new claims. **Queue pause does not
   pause backend processing.** Stop extension workers using the popup's draining Stop control.
   Keep Chrome/offscreen sessions alive until complete staged videos finish uploading; a reload or
   browser restart discards prior-session OPFS files. Do not Clear Connection.
2. Wait for active downloads/uploads and received processing stages to finish; check both worker
   assignments and backend processing. Coordinate maintenance so administrators do not queue jobs,
   regenerate/delete PDFs, change settings or start discovery. Resolve paused/intervention jobs
   explicitly and record their states. Retained interrupted sources remain recoverable.
3. Validate quietly, then stop only this application's containers. Never print resolved config,
   because it contains credentials. Do not stop other homelab services.

   ```sh
   docker compose --env-file /absolute/private/production.env -f compose.production.yml config --quiet
   docker compose --env-file /absolute/private/production.env -f compose.production.yml stop
   ```

4. Create and verify the offline pre-deployment bundle below before changing image references.
   Backend startup runs Alembic and also takes a database-only snapshot before a pending migration;
   that snapshot alone is insufficient for database/media rollback.
5. After approval and GHCR publication, pull the reviewed images, then recreate services using the
   same environment, project and external volume:

   ```sh
   docker compose --env-file /absolute/private/production.env -f compose.production.yml pull
   docker compose --env-file /absolute/private/production.env -f compose.production.yml up -d --no-build --wait --wait-timeout 180
   docker compose --env-file /absolute/private/production.env -f compose.production.yml ps
   ```

6. Check proxy `/healthz` and backend `/api/v1/ready` through the LAN URL, protected APIs returning
   401 without login, administrator login/CSRF, existing PDF bytes, historical screenshots, paired
   installations and preserved settings. Check container architecture is `amd64`, native tools run,
   and only frontend has a published port. Read bounded logs without exporting credentials.
7. Resume queue/workers only after checks pass. Configuration updates require recreation; restart
   alone does not reload Compose environment values. Keep initial processing/download capacity one.

No atomic automatic drain/deploy workflow exists. The manual coordinated maintenance window is
required. Do not claim queue pause alone is a safe backup boundary.

## Backup, verification and isolated restoration

`backend/app/infrastructure/deployment_backup.py` is a standalone, standard-library script, also
available as `python -m app.infrastructure.deployment_backup` inside backend images. It snapshots
SQLite through the backup API, omits the primary DB's transient sidecars, copies **all** application
media/history/receipts/logs plus requested config files, inventories SHA-256 hashes, checks SQLite
integrity/foreign keys and publishes a new bundle by rename. It rejects links/special files and
existing destinations. Copies are streamed, without loading media into RAM. Files are private;
CLI sets umask 077. No credentials or database rows are logged.

All writers must be stopped. `--offline` is the operator's explicit assertion of this condition;
the script cannot prove that other processes have stopped. Online SQLite backup alone does not
make media consistent. Use a protected backup filesystem outside the source storage and preferably
an independently backed-up device. Never use an incomplete `.pending` directory as a backup.
Checksums detect accidental corruption, not malicious modification; restrict access and encrypt
external/offsite copies using the operator's existing backup system.

On the homelab, use the Docker volume mountpoint from `docker volume inspect` (with the exact
configured volume name). Do not guess the mountpoint or use Docker Desktop/Colima host paths.
The following placeholders must be replaced with operator-reviewed paths, after approval:

```sh
sudo python3 backend/app/infrastructure/deployment_backup.py backup \
  --storage /absolute/application-volume-mountpoint \
  --destination /absolute/protected-backups/predeploy-UNIQUE_VERSION \
  --config /absolute/private/production.env \
  --config /absolute/deployment/compose.production.yml \
  --config /absolute/deployment/deploy/nginx-lan.conf.template \
  --offline
sudo python3 backend/app/infrastructure/deployment_backup.py verify /absolute/protected-backups/predeploy-UNIQUE_VERSION
sudo python3 backend/app/infrastructure/deployment_backup.py restore \
  /absolute/protected-backups/predeploy-UNIQUE_VERSION \
  --destination /absolute/NEW-isolated-restore
```

The restored tree contains `data/`, `config/` and `manifest.json`. Verification also runs after copy.
Test with isolated storage and a different project/port before any real recovery. For a container
restore drill, create a **new** test volume and copy `data/` into it while all its writers are stopped;
set ownership to backend UID/GID 10001:10001, retain private permissions, then point a separate
private test environment at that volume. Never copy over the working database. Restore includes
administrator sessions and installation credentials: protect it like the live data. Configure
restored image references and absolute paths deliberately; do not blindly run archived config.

For real disaster recovery, keep the failed volume intact, restore a verified matching bundle to a
new volume and switch the reviewed external-volume setting only after isolated verification. Failed
copy/verification exits nonzero and leaves original data untouched. Preserve failed source media;
never delete videos before a verified PDF exists. Keep enough free disk for source, backup and restore.

Rollback to previous images is safe only when they support the current schema. After an incompatible
migration, restore the matching pre-deployment **database and media together** into new storage,
then use its compatible image pair. Data created after the snapshot will not exist in that restored
copy; preserve the failed volume for reconciliation. Do not assume Alembic downgrade is a production
rollback plan. No automatic retention/deletion scheduler is added.

## Phase 9.8 preparation record

At Phase 9.8, the Quality workflow ran tests/builds and AMD64 Docker integration. Phase 9.8 corrected missing
FFmpeg setup, production test credentials and historical Docker fixture seeding; it removes the
ARM Docker integration matrix. It does not publish, deploy, install a runner or select a production
branch. The following requirements were deferred then; current implementation appears below:

- Approved production-branch trigger → quality gates → build **both** images with
  `docker/build-push-action`, `platforms: linux/amd64`, and publish to GHCR with least-privilege
  `packages: write`. Use immutable full-commit tags and record resolved digests. Never add an ARM64
  target or a multi-architecture build. Keep package visibility private unless separately approved.
- Validate native media tools and PyMuPDF on AMD64; audit image OS packages as well as lockfiles.
- Dedicated trusted self-hosted runner, serialized deployment, protected environment approval,
  manual/verified drain gate, verified pre-deployment backup, pull/recreate, health and auth checks.
  Never execute untrusted pull-request code on the deployment runner. Docker-group access is privileged.
- Secrets and GHCR pull credentials remain outside Git/images and out of logs. Preserve project,
  external volume and administrator secret; retain previous compatible image pair for rollback.

Proposed first release: **v0.1.0** after manual acceptance, firewall/network validation, GHCR image
publication and actual homelab deployment checks. No release tag has been created.

## Automated production workflow — Phase 9.9

`production.yml` runs exclusively on pushes to `production`. It calls Quality (including hosted
Playwright), builds only linux/amd64 images, verifies architecture/native tools/non-root runtime,
blocks fixable HIGH/CRITICAL OS and dependency findings, then publishes full-SHA
tags and records digest references. Extension ZIP includes manifest version and full commit SHA.
Both image records must name the tested commit before deployment.
The user explicitly approved distribution-unfixed high/critical risks for this trusted LAN on
2026-12-01. Full reports retain unfixed findings as workflow artifacts; the release is not
vulnerability-free. Reassess this acceptance when changing exposure or media trust. A failed check, scan, build or
extension package prevents deployment. GHCR publication uses job-scoped packages:write; deployment
uses packages:read and temporary Docker credentials removed when the deployment process exits.
A process kill can leave the private temporary directory; remove stale ytlecture-ghcr directories
only after verifying no active deployment owns them. New production packages use the repository name plus `-production-backend` /
`-production-frontend`. CI verifies GHCR reports private visibility before producing a deployable
manifest. The original code-only image packages were observed publicly accessible; the user
requested replacement private names. Existing public packages are retained without deletion.
Both replacement package settings were changed to Private with explicit user approval; anonymous pulls were independently denied (401).
Do not assume repository visibility determines package visibility; verify each package before use.

Repository variables: `PRODUCTION_ORIGIN`, `PRODUCTION_ALLOW_LAN_HTTP`, `DEPLOYMENT_ROOT`.
Use the same origin in the server configuration and extension build. For this inspected homelab the
deployed settings are `http://192.168.0.100:8080`, `true`, `/opt/ytlecture2slide`. These are deployment
settings, not application constants. Production environment permits only the production branch.
Protect production against deletion and force pushes. Do not require pre-push Quality status checks:
Quality runs only after an accepted production push, and its success gates image publication and
deployment. A failing commit can reach the production branch, but cannot be deployed by the workflow.
Ruleset `28448931` retains deletion/non-fast-forward protection with no bypass actors; its four
required status checks were removed on 2026-12-01 to support production-only Actions triggers.
Workflow concurrency and host flock prevent simultaneous deployments.

### Dedicated runner provisioning

Review `deploy/install-runner.sh` and `runner-guard.sh` from a verified commit. Supply official
`actions/runner` release version and published linux-x64 SHA256 as environment settings. Run installer
as root with `RUNNER_REPOSITORY` and `DEPLOYMENT_ROOT` set. The short-lived repository registration
token is read silently from stdin; never paste it into an echoed shell command or save it in Git.
Installer refuses existing identities/directories. It creates a dedicated service account, grants
Docker group access, verifies/downloads official runner software and enables its systemd service.
Service drop-in points to a root-owned hook outside the runner directory. Hook accepts only push /
production / exact production.yml workflow / deploy job; all PR workloads fail before job steps.
Keep the service/drop-in/hook root-owned, protect production and review all workflow changes.
A public-repository self-hosted runner remains a privileged security boundary: trusted production
code and Docker-group access can control the host. Do not grant general contributors write access.
Use organization runner groups restricted to selected workflows when that hosting model is available.

Check `systemctl is-enabled <runner-service>` and `systemctl is-active <runner-service>`, runner
online status in GitHub, and guard tests. Runner needs outbound HTTPS only; no new inbound listener,
SSH tunnel, webhook or router forwarding. Existing homelab containers/networks/volumes are unrelated.

Create the private production.env once from the example, mode 600, owned by the runner. Generate a
fresh administrator secret locally (`secrets.token_urlsafe(48)`), write it directly into the file and
never echo it. Preserve an existing installation's secret and data. Set absolute APP_ENV_FILE,
private LAN interface, trusted CIDR, exact trusted hosts (including backend/loopback health names),
explicit HTTP opt-in or configured TLS. Pre-create a new dedicated external Docker volume; never
adopt development data automatically. Current deployment paths:

- `<DEPLOYMENT_ROOT>/production.env`: persistent private configuration.
- `<DEPLOYMENT_ROOT>/releases/<commit>/`: Compose, proxy template, image pair and release manifest.
- `<DEPLOYMENT_ROOT>/current`: atomically selected successful release.
- `<DEPLOYMENT_ROOT>/backups/predeploy-<timestamp>/`: private verified DB/media/config bundle.
- Docker volume selected by APPLICATION_DATA_VOLUME: persistent database and media, backend UID 10001.

### Automated maintenance and rollback

Deployment pulls the candidate pair before stopping services. The existing backend's local operator
CLI sets `app_settings.deployment_maintenance=true`, persists across restarts, and leaves the saved
queue preference untouched. New claims report queue_paused. Administrator mutations/pairing creation
return 503; authenticated reads, login/logout and installation transfers remain available.
The drain checks all job leases, download/upload stages, backend work/retries and completed-job
cleanup. Paused/failed sources are preserved. Timeout defaults to 900 seconds and aborts the update;
set `DEPLOY_DRAIN_TIMEOUT_SECONDS` in the runner service environment for longer lectures.

After draining, frontend then backend stop gracefully; an offline drain check precedes the full
backup. Backups are verified before image updates. Every health check, SQLite integrity/FK check,
login, protected-read, CSRF/hostile-origin rejection, logout and retained artifact hash must pass
before maintenance ends. Avoid administrator actions already in flight when maintenance begins;
writer shutdown and final drain prevent them from making the backup inconsistent.

Failures restore the previous pair only when Alembic revision **and actual SQLite schema** are
unchanged. If schema changed or cannot be checked, services stay stopped. Keep live data intact,
verify the recorded bundle, restore to NEW isolated storage using the earlier recovery procedure,
then review any newer data before switching volumes. Never blindly restore over live storage.
Initial-deployment failures preserve fresh data and stop containers; investigate before another
attempt. A non-empty volume without current release is deliberately refused.

For an interrupted deployment, inspect current/release manifests and this project's container state
before rerunning. Gate persists until an operator explicitly ends it. To recover an aborted drain
with healthy unchanged containers, use this release's Compose/private env and run:
`docker compose ... exec -T backend python -m app.infrastructure.deployment_maintenance end`.
Do not end maintenance after an unverified schema-changing update. Inspect only bounded application
logs. Never print Compose config, environment files or Docker credential files. Keep enough disk for
complete backups and isolated recovery; backups have no automatic retention deletion.

### Extension installation and updates

Download production-extension-<SHA> artifact from the successful Production run. Extract its versioned
ZIP into a stable private local directory, then manually Load unpacked in chrome://extensions.
For updates, replace files in the existing unpacked directory and manually Reload the same entry;
preserve pairing/preferences and finish staged uploads before reload. Do not remove the existing
extension or Clear Connection. Connect to the deployment origin and approve pairing in the dashboard
when needed. Codex does not operate Chrome extension UI or perform live YouTube acceptance.
