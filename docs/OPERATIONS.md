# Installation, daily operation and recovery

Current checkpoint (2026-11-30): workers are stopped after manual bug-fix investigation.
Fresh background startup and a retained tab with missing ownership proof remain unresolved.
Read [the checkpoint report](MANUAL_TESTING_BUGFIX_REPORT.md) before starting workers; review
retained tabs explicitly. The deployment and all original media/pairing are preserved.


Use README.md for the supported Python/Node prerequisites, environment table, Docker build,
extension build/load and GUI pairing steps. Keep the existing Compose project name and
`application-data` volume when upgrading; changing project names selects different storage.
The normal URL is http://127.0.0.1:8080. Only the frontend proxy is published, on loopback by default. All workspace APIs and artifacts
require authentication. For a remote Ubuntu LAN deployment, configure exact trusted hosts and
either frontend TLS or explicit trusted-LAN HTTP opt-in as described in README.md. HTTP allows
LAN interception of credentials. Never publish FastAPI or mount application storage in Nginx.

## Upgrade

1. Stop extension workers in the existing popup. Pause or cancel jobs explicitly as appropriate;
   preserve their screenshots. Keep concurrency 1 pending live acceptance.
2. Preserve `.env`, Chrome profile/installation and the Compose volume. Record the installed
   build and take a verified backup. Do not clear extension storage or regenerate credentials.
3. Run `docker compose config --quiet`, then `docker compose build`.
4. Run `docker compose stop backend`, then `docker compose up -d --force-recreate --wait`.
   The startup migration creates an integrity-checked SQLite backup before a pending upgrade.
   A backup failure stops migration; fix space/permissions and retry rather than bypassing it.
5. Check `/api/v1/ready`, check `/login` (sessions persist across backend restart), and
   check channels, jobs, PDF Library and Connected Extensions. Installation pairing persists.
6. Rebuild the extension (`npm ci && npm run build` in `extension`) and reload its existing
   unpacked entry. Reload does not require a new installation or new pairing.

## Daily operation

Manage channels, run manual discovery, inspect exclusions, queue authorized lectures in Videos,
then Start workers in the paired extension. The backend owns assignments, retries and recovery.
Monitor Processing Jobs and resolve consent/authentication challenges in Chrome before explicit
resume. Preview screenshots and completed PDFs; download individual files or selected ZIPs.
Use Recapture to preserve original captures while producing a separate job. No scheduled
discovery or automatic screenshot deletion runs.

Ordinary search keywords retain YouTube's server-side query semantics. Use `*` as a channel's
search keyword only when you explicitly want all uploads in the rolling lookback window.
This mode caches `channels.contentDetails.relatedPlaylists.uploads`, walks `playlistItems`
and batches new video metadata. Live/upcoming searches remain because upload playlists do not
reliably include them; ongoing streams are deferred and checked on subsequent manual runs.
Known persisted videos skip repeated metadata calls without altering their processing/exclusion
history. Quota accounting lasts for the backend process and resets at Pacific midnight;
Google's authoritative quota enforcement survives process restarts and other API clients.

## Screenshot retention

Settings → Screenshot storage requires administrator login. The retention default is **30 days**
from the job's last update. Saving a period changes only eligibility for manual cleanup; zero
makes verified completed captures immediately eligible. **Automatic deletion is disabled** and
requests to enable it are rejected pending explicit policy approval and a future implementation.

1. Save the desired retention period and run **Dry run cleanup**.
2. Review screenshot/PDF logical bytes, reclaimable bytes, protected jobs and verification errors.
   These totals cover registered capture records, not all historical media, filesystem block
   allocation, logs, database backups or orphan files. Unknown files are never deleted.
3. Confirm removal and choose **Clean verified screenshots**. The backend rechecks state and
   every scheduled frame/page, exact embedded JPEG SHA-256/size/dimensions, committed PDF size
   and durable file publication. Incomplete/failed/paused/intervention/active jobs are protected.
4. The committed archive marker precedes deletion. Interrupted/repeated cleanup is safe; the PDF
   is retained and original JPEG bytes remain recoverable. A damaged archive blocks cleanup.

Preview restores only the requested JPEG, so screenshot usage can increase again after cleanup.
Regeneration restores all originals before replacing the PDF. Explicit PDF deletion first
restores all archived screenshots; insufficient space or failed verification prevents deletion.
Retain the PDF **and database together** in backups after cleanup: the database records map
chronological pages to timestamps and original JPEG hashes. Neither unknown/historical media
nor database backups participate in screenshot cleanup. No cleanup was run on user media
while developing this phase.

API (all under `/api/v1`, administrator auth, CSRF header for cookie mutations):

- `GET capture/admin/storage`: verified usage/eligibility inspection, no deletion.
- `PUT capture/admin/storage/policy`: `{ "retention_days": 30, "automatic_deletion": false }`.
- `POST capture/admin/storage/cleanup?dry_run=true`: default, no deletion.
- `POST capture/admin/storage/cleanup?dry_run=false`: explicit manual cleanup; returns actual
  cleaned files/bytes plus protected/error information. Re-run inspection for current usage.

Large libraries require deliberate on-demand inspection; storage inspection is not a routine
progress poll. Reports may become stale while other jobs change; cleanup independently rechecks.
Do not manually edit capture directories while operations run.

## Backup

Stop workers and application writers before copying the entire `/data` volume. Include the
SQLite database, capture PDFs/JPEGs, historical PDFs/media and existing database backups. Store
the volume archive outside that volume, with restricted permissions; separately back up `.env`
and the Chrome profile through an appropriate private backup mechanism. Never put credentials
or backup archives in Git. Verify archive readability and file counts/hashes before relying on it.

For a consistent database-only snapshot while the backend is running:

```sh
docker compose exec -T backend python -c 'from pathlib import Path; from app.infrastructure.database_backup import backup_database; print(backup_database(Path("/data/database/app.db")))'
```

This uses SQLite's backup API, includes committed WAL data, checks integrity and publishes a
private backup under `/data/database/backups`. It does not back up the associated media. A raw
copy of only `app.db` while WAL writers run is not a valid substitute.

## Restore

Stop workers and backend. Preserve the current volume as a separate recovery copy. Restore the
trusted full-volume backup to the intended Compose volume with UID/GID permissions compatible
with container user 10001; restore `.env` privately. Do not combine an older database with newer
cleaned captures without checking page mappings/hashes. Check SQLite `PRAGMA integrity_check`
on the restored database, then start the same Compose project and allow verified additive
migrations. Confirm channels/job counts, Connected Extensions and PDF/archived JPEG previews
before restarting workers. Test the restore first in an isolated volume and port.

## Troubleshooting

- **Administrator session expired:** sign in at `/login` again; keep extension pairing intact.
- **Pairing pending:** approval expires after five minutes. Check matching backend URL and the
  pending request, approve once, and allow polling to finish. Normal polling has its own budget;
  repeated wrong secrets remain rate-limited. Do not expose secrets in URLs or screenshots.
- **No assigned work:** inspect backend capacity, exclusions, paused/intervention states and
  backoff deadlines. Starting four slots does not override a backend capacity of one.
- **Worker lease expired:** the backend queues missing frames; obsolete generation uploads are
  rejected. Resolve access/ownership warnings before resuming. Do not adopt unrelated tabs.
- **Background/minimized timeout:** preserve evidence and use the manual acceptance checklist;
  never relax decoded-frame validation to make a run appear complete.
- **Storage cleanup verification error:** preserve remaining sources and restore/verify the
  archive. Failed jobs remain protected. A dry run never changes source media.
- **Regeneration/PDF deletion fails after cleanup:** ensure enough disk for restored JPEGs and
  verify the PDF/database backup; the operation must preserve the only recoverable copy.
- **SQLite busy:** keep one backend process, use local persistent storage with WAL locking,
  stop concurrent maintenance writers, and inspect disk latency. Busy timeout is five seconds;
  retries/recovery must not be replaced by concurrent ad hoc database edits.
- **Quota exhausted:** wait until Pacific midnight or check the Google Cloud quota allocation.
  Retain already discovered rows; do not automatically loop discovery or restart to evade quotas.
- **Backend unhealthy:** inspect structured logs, disk space/permissions and migration backup
  errors. Keep all media and installation credentials while resolving the cause.

Pending Chrome tests and explicit pass criteria: [manual checklist](MANUAL_ACCEPTANCE_CHECKLIST.md).
Actual phase checks and limitations: [Phase 8.2F report](PHASE8_2F_REPORT.md).

## Connection and worker preference

Enter the backend origin, **Save URL**, then **Connect to Backend** and approve the existing
secure request in Settings. Reopening the popup validates authentication; a saved token alone
is insufficient. Invalid/revoked credentials return to the saved URL for fresh approval.
**Clear Connection** stops workers, waits for in-flight work, verifies/closes owned tabs and
clears local URL/auth/pairing state. Backend history/media and worker preference remain. An
ownership error preserves evidence and configuration instead of guessing which tab to close.

The selected integer worker count (1–4) persists in Chrome local storage independently of pairing.
Actual slots respect backend capacity; choosing four when capacity is one does not overwrite
that preference. Keep production capacity one until the report's open acceptance items pass.

## Phase 9.6 restart and storage behavior

The single backend process recovers durable upload receipts before processing resumes. Complete
staged bodies with valid receipts are checksummed and published; expired leases do not require
another acquisition of that verified media. Pause/cancel remains effective, and revoked installations
cannot acquire new rights through recovery. Corrupt/orphan/conflicting receipts and potentially
complete bodies stay available for operator repair. Warnings identify the job without logging secrets.
A legacy video with no receipt still requires operator review or an authorized full retransmission.

Interrupted extraction rechecks the source receipt and existing JPEG hashes, reuses completed
full-decode validation, and extracts only missing/damaged frames. PDF retries use complete verified
screenshots. Source deletion still requires full committed PDF verification; interrupted deletion
can repeat safely. Processing timeouts apply per execution attempt, excluding backend downtime.

Upload requests restart from zero; no byte-level resume exists. A new offscreen session removes
previous-session temporary media and reports it missing to the backend. Keep the original extension installation,
pairing and saved preferences; reload the rebuilt unpacked extension manually.

Application JSON logs retain their existing 5 MB × 4 rotation. Docker stdout/stderr now defaults to
10 MB × 3 per service (`DOCKER_LOG_MAX_SIZE`, `DOCKER_LOG_MAX_FILES`); recreate services after changing
these settings. Diagnostic history remains capped at 5,000 events / approximately 2 MiB, including
pending entries, and slow Chrome storage no longer accumulates queued snapshots. No historical
screenshots, PDFs, recoverable failed/cancelled media, database backups or execution-event rows are
automatically purged. Review disk growth and keep verified backups externally; those histories
require deliberate operator retention decisions. Persistent lock files are intentional, not leaked locks.

See [Phase 9.6 report](PHASE9_6_REPORT.md) for measured fixture timings, actual checks and manual
restart/concurrency acceptance. Live four-worker throughput and Chrome RSS require user testing.

## Temporary OPFS staging

Current extension builds write video chunks to the extension-private `lecture-video-staging` OPFS
directory. This is separate from `chrome.storage.local` pairing/preferences and the backend volume.
The shared 1 GiB staging budget includes active bodies, completed files and files awaiting deletion;
it is not a RAM limit. No additional storage permission or IndexedDB database is introduced.

Same-session pause/resume and backend-directed upload retries reuse the verified file. Receipt,
cancellation, terminal failure and Clear Connection remove it after I/O stops. Deletion errors
remain visible/charged and prevent new acquisitions until cleanup succeeds. Clear Connection
reports failure and preserves credentials when cleanup cannot finish; retry after fixing storage.
Storage initialization/quota/write/read failures never fall back to full-video RAM retention.

A genuinely new offscreen document purges only its staging directory before claiming work.
Ordinary service-worker wake does not purge a live document. No previous-session file is adopted
or resumed, even if physically left on disk after a crash. Chrome storage quotas/eviction and
physical disk space still apply; errors follow existing bounded backend retries where assigned.

Reload the existing `extension/dist` entry manually, without removing pairing. No backend deployment
or database migration is needed for this follow-up. Before normal rollout, run the
[memory acceptance procedure](OPFS_MEMORY_ACCEPTANCE.md); actual browser RAM reduction and throughput
remain unverified until those measurements pass. The push-based SDK can buffer upstream when disk
writes are slow. Stop rollout if buffering merely moves there; do not change SABR/QUIC behavior.
