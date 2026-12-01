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

## Phase 9.9 CI/CD contract (not implemented)

Existing Quality workflow runs tests/builds and AMD64 Docker integration. Phase 9.8 corrects missing
FFmpeg setup, production test credentials and historical Docker fixture seeding; it removes the
ARM Docker integration matrix. It does not publish, deploy, install a runner or select a production
branch. Remaining future implementation:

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
