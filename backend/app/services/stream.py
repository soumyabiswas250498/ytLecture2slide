"""Backend stream controller. No acquisition, media transfer or processing executors."""

import logging
import time
from uuid import uuid4

from app.core.config import Settings
from app.domain.capture import CaptureError, WorkerState, classify_failure_reason
from app.domain.stream import (
    TERMINAL,
    StreamAction,
    StreamCommand,
    StreamCreate,
    StreamInstructions,
    StreamJob,
    StreamReport,
    StreamStatus,
    TransferProgress,
    validate_transition,
)
from app.domain.stream_history import Availability
from app.domain.stream_readiness import READINESS_EXPIRED, READINESS_REASONS
from app.infrastructure.capture_models import CaptureInstallationRecord, StreamAvailabilityRecord
from app.repositories.stream import StreamRepository, StreamTransaction
from app.services.capture_recovery import retry_delay

logger = logging.getLogger(__name__)


class StreamService:
    def __init__(self, repository: StreamRepository, settings: Settings) -> None:
        self.repository = repository
        self.settings = settings

    def availability(self, installation: str, payload: Availability) -> None:
        with self.repository.stream_transaction() as tx:
            row = tx.session.get(StreamAvailabilityRecord, installation)
            if row is None:
                row = StreamAvailabilityRecord(installation_id=installation)
                tx.session.add(row)
            row.heartbeat_at = time.time()
            row.enabled = payload.enabled
            row.selected_workers = payload.selected_workers
            row.effective_capacity = (
                min(
                    payload.effective_capacity,
                    payload.selected_workers,
                    self.settings.capture_concurrent_limit,
                )
                if payload.enabled
                else 0
            )
            row.active_workers = payload.active_workers

    @staticmethod
    def _transition(job: StreamJob, status: StreamStatus, now: float) -> None:
        validate_transition(job.status, status)
        if job.status != status:
            logger.info(
                "Stream state changed",
                extra={"job_id": job.id, "previous_status": job.status, "status": status},
            )
        job.status = status
        job.updated_at = now

    def create(self, request: StreamCreate) -> StreamJob:
        with self.repository.stream_transaction() as tx:
            for existing in tx.stream_jobs():
                if existing.request.request_id == request.request_id:
                    if existing.request != request:
                        raise CaptureError("Request identity already used with different input")
                    return existing
                if (
                    existing.request.youtube_video_id == request.youtube_video_id
                    and existing.status not in TERMINAL | {"failed"}
                ):
                    raise CaptureError("Video already has an unfinished stream job")
            now = time.time()
            job = StreamJob(id=str(uuid4()), request=request, created_at=now, updated_at=now)
            tx.save_stream(job)
            return job

    def queue(self, running: bool | None = None) -> bool:
        with self.repository.stream_transaction() as tx:
            if running is not None:
                tx.set_queue_running(running)
            return tx.queue_running()

    def get(self, job_id: str) -> StreamJob:
        self.recover()
        with self.repository.stream_transaction() as tx:
            return tx.stream_job(job_id)

    def jobs(self, offset: int = 0, limit: int = 100) -> list[StreamJob]:
        from itertools import islice

        self.recover()
        with self.repository.stream_transaction() as tx:
            return list(islice(tx.stream_jobs(), offset, offset + limit))

    @staticmethod
    def _release(tx: StreamTransaction, job: StreamJob, now: float) -> None:
        if job.assigned_installation_id and job.assigned_worker_id:
            worker = tx.get_worker(job.assigned_installation_id, job.assigned_worker_id)
            if worker and worker.assigned_job_id == job.id:
                worker.assigned_job_id = None
                worker.lease_expires_at = None
                worker.status = "idle"
                tx.upsert_worker(worker, now=now)
        job.lease_expires_at = None

    def _retry_deadline(self, failure_count: int, now: float) -> float:
        return now + retry_delay(
            max(1, failure_count),
            self.settings.capture_retry_base_delay_seconds,
            self.settings.capture_retry_max_delay_seconds,
        )

    def _retry(self, job: StreamJob, reason: str, now: float) -> None:
        job.failure_reason = reason
        job.retry_count += 1
        category = classify_failure_reason(reason)
        if category == "intervention_required":
            self._transition(job, "awaiting_user_action", now)
        elif category == "permanent" or job.retry_count > self.settings.capture_max_retries:
            self._transition(job, "failed", now)
        else:
            self._transition(job, "retrying", now)
            job.next_retry_at = self._retry_deadline(job.retry_count, now)

    def _defer_readiness(self, job: StreamJob, reason: str, now: float) -> None:
        if job.readiness_wait_started_at is None:
            job.readiness_wait_started_at = now
            job.readiness_deadline_at = now + self.settings.stream_readiness_window_seconds
        assert job.readiness_deadline_at is not None
        job.readiness_check_count += 1
        if self._expire_readiness(job, now):
            return
        job.failure_reason = reason
        delay = retry_delay(
            job.readiness_check_count,
            self.settings.stream_readiness_base_delay_seconds,
            self.settings.stream_readiness_max_delay_seconds,
        )
        job.next_retry_at = min(now + delay, job.readiness_deadline_at)
        self._transition(job, "retrying", now)

    def _expire_readiness(self, job: StreamJob, now: float) -> bool:
        if job.readiness_deadline_at is None or now < job.readiness_deadline_at:
            return False
        job.failure_reason = READINESS_EXPIRED
        job.next_retry_at = None
        self._transition(job, "failed", now)
        return True

    def recover(self) -> None:
        """Keep live leases on restart; reconcile expired/orphaned assignments on polls."""
        now = time.time()
        with self.repository.stream_transaction() as tx:
            for job in tx.stream_jobs(eligible_only=True):
                if (
                    job.status == "retrying"
                    and job.failure_reason in READINESS_REASONS
                    and job.desired_state == "running"
                    and job.lease_expires_at is None
                    and self._expire_readiness(job, now)
                ):
                    tx.save_stream(job)
            for job in tx.stream_jobs(leased_only=True):
                assert job.lease_expires_at is not None
                worker = (
                    tx.get_worker(job.assigned_installation_id, job.assigned_worker_id)
                    if job.assigned_installation_id and job.assigned_worker_id
                    else None
                )
                if (
                    job.lease_expires_at > now
                    and worker is not None
                    and worker.assigned_job_id == job.id
                ):
                    continue
                self._release(tx, job, now)
                job.assignment_generation += 1
                if job.command and job.command.acknowledged_at is None:
                    job.command.invalidated_at = now
                if job.desired_state == "paused":
                    self._transition(job, "paused", now)
                elif job.status not in TERMINAL | {"failed", "awaiting_user_action"}:
                    self._retry(job, "worker_disconnected", now)
                tx.save_stream(job)

    def control(self, job_ids: list[str], action: StreamAction) -> list[StreamJob]:
        self.recover()
        now = time.time()
        with self.repository.stream_transaction() as tx:
            jobs = [tx.stream_job(job_id) for job_id in dict.fromkeys(job_ids)]
            for job in jobs:
                self._control(tx, job, action, now)
                tx.save_stream(job)
            return jobs

    def _control(
        self, tx: StreamTransaction, job: StreamJob, action: StreamAction, now: float
    ) -> None:
        if job.status in TERMINAL:
            if action == "cancel" and job.status == "cancelled":
                return
            raise CaptureError("Terminal job cannot be controlled")
        if (
            job.command
            and job.command.acknowledged_at is None
            and job.command.invalidated_at is None
        ):
            if job.command.action == action:
                return
            if action != "cancel":
                raise CaptureError("Awaiting acknowledgment of previous command")
        if action == "cancel":
            job.desired_state = "cancelled"
            self._transition(job, "cancelled", now)
        elif action == "pause":
            if job.status != "paused":
                job.suspended_stage = job.status
            job.desired_state = "paused"
            if job.lease_expires_at is None:
                self._transition(job, "paused", now)
        elif action in {"start", "resume"}:
            allowed = {"queued"} if action == "start" else {"paused", "awaiting_user_action"}
            if job.status not in allowed:
                raise CaptureError(f"Cannot {action} job in {job.status}")
            job.desired_state = "running"
            if job.lease_expires_at is None:
                target: StreamStatus = (
                    (job.suspended_stage or "uploaded")
                    if job.receipt_id
                    else ("retrying" if job.readiness_wait_started_at is not None else "queued")
                )
                self._transition(job, target, now)
            if not job.retained_media_id:
                # Acquisition restarts from zero; no byte-level resume is promised.
                job.progress = None
        elif action == "retry":
            if job.status != "failed":
                raise CaptureError("Only failed jobs can be explicitly retried")
            if job.retry_count > self.settings.capture_max_retries:
                raise CaptureError("Retry budget exhausted; create a new job after review")
            job.desired_state = "running"
            job.readiness_wait_started_at = None
            job.readiness_deadline_at = None
            job.readiness_check_count = 0
            # Explicit user retry can revisit a permanent failure, within the same budget.
            # Scheduling does not count as another failure or reset prior attempts.
            self._transition(job, "retrying", now)
            job.next_retry_at = self._retry_deadline(job.retry_count, now)
        job.command = StreamCommand(
            id=str(uuid4()),
            action=action,
            assignment_generation=job.assignment_generation,
            requested_at=now,
        )
        if job.lease_expires_at is None:
            job.command.acknowledged_at = now
        if action == "cancel":
            # Preserve command identity for read-only delivery, revoke all mutation rights.
            self._release(tx, job, now)
            job.assignment_generation += 1

    def _instructions(self, job: StreamJob | None, reason: str | None = None) -> StreamInstructions:
        next_stage = None
        if (
            job
            and job.desired_state == "running"
            and job.receipt_id is None
            and job.status in {"preparing", "downloading", "downloaded", "uploading", "retrying"}
            and (
                job.command is None
                or job.command.acknowledged_at is not None
                or job.command.invalidated_at is not None
            )
        ):
            if job.status == "retrying" and job.next_retry_at and job.next_retry_at > time.time():
                next_stage = None
            elif job.retained_media_id:
                next_stage = "uploading"
            elif job.status in {"preparing", "downloading"}:
                next_stage = job.status
            elif job.status == "retrying":
                next_stage = "preparing"
        return StreamInstructions(
            job=job,
            reason=reason,
            next_stage=next_stage,
            retry_at=job.next_retry_at if job else None,
            heartbeat_interval_seconds=self.settings.capture_heartbeat_interval_seconds,
        )

    def claim(self, installation: str, worker_id: str) -> StreamInstructions:
        self.recover()
        now = time.time()
        with self.repository.stream_transaction() as tx:
            worker = tx.get_worker(installation, worker_id)
            if worker is None:
                raise CaptureError("Register worker through capture API first", 404)
            if worker.assigned_job_id:
                return self._instructions(tx.stream_job(worker.assigned_job_id))
            if not tx.queue_running():
                return self._instructions(None, "queue_paused")
            if tx.active_job_count() >= self.settings.capture_concurrent_limit:
                return self._instructions(None, "concurrency_limit_reached")
            for job in tx.stream_jobs(eligible_only=True):
                if (
                    job.status not in {"queued", "retrying"}
                    or job.lease_expires_at is not None
                    or job.receipt_id is not None
                    or job.desired_state != "running"
                    or (job.next_retry_at is not None and job.next_retry_at > now)
                ):
                    continue
                # Complete media belongs to its installation, never another browser.
                if job.retained_media_id and job.media_installation_id != installation:
                    continue
                job.assignment_generation += 1
                job.assigned_installation_id = installation
                job.assigned_worker_id = worker_id
                job.lease_expires_at = now + self.settings.capture_lease_timeout_seconds
                self._transition(job, "downloaded" if job.retained_media_id else "preparing", now)
                worker.assigned_job_id = job.id
                worker.assignment_generation = job.assignment_generation
                worker.status = "assigned"
                worker.last_heartbeat_at = now
                worker.lease_expires_at = job.lease_expires_at
                tx.upsert_worker(worker, now=now)
                tx.save_stream(job)
                return self._instructions(job)
            return self._instructions(None, "no_eligible_jobs")

    @staticmethod
    def _identity(job: StreamJob, installation: str, worker_id: str) -> None:
        if job.assigned_installation_id != installation or job.assigned_worker_id != worker_id:
            raise CaptureError("Assignment belongs to another worker")

    def poll(
        self, installation: str, worker_id: str, job_id: str, generation: int
    ) -> StreamInstructions:
        self.recover()
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            self._identity(job, installation, worker_id)
            cancel = job.command and job.command.action == "cancel"
            expected = (
                job.command.assignment_generation
                if cancel and job.command
                else job.assignment_generation
            )
            if generation != expected:
                raise CaptureError("Assignment expired or superseded")
            return self._instructions(job)

    def _assignment(
        self,
        tx: StreamTransaction,
        job: StreamJob,
        installation: str,
        worker_id: str,
        generation: int,
        now: float,
    ) -> WorkerState:
        self._identity(job, installation, worker_id)
        worker = tx.get_worker(installation, worker_id)
        if (
            job.assignment_generation != generation
            or job.lease_expires_at is None
            or job.lease_expires_at <= now
            or worker is None
            or worker.assigned_job_id != job.id
            or worker.assignment_generation != generation
        ):
            raise CaptureError("Assignment expired or superseded")
        return worker

    def report(
        self, installation: str, worker_id: str, job_id: str, report: StreamReport
    ) -> StreamInstructions:
        self.recover()
        now = time.time()
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            # A revoked cancellation can only acknowledge its exact command, never report work.
            if (
                job.status == "cancelled"
                and report.command_id
                and not report.result
                and not report.progress
            ):
                self._identity(job, installation, worker_id)
                self._ack(job, report, now)
                tx.save_stream(job)
                return self._instructions(job)
            worker = self._assignment(
                tx, job, installation, worker_id, report.assignment_generation, now
            )
            save = False
            if report.command_id:
                self._ack(job, report, now)
                save = True
                if job.desired_state == "paused":
                    self._transition(job, "paused", now)
                    if job.progress and job.retained_media_id:
                        job.progress = job.progress.model_copy(
                            update={"stage": "downloaded", "upload": TransferProgress()}
                        )
                elif job.status == "paused":
                    self._transition(
                        job, "downloaded" if job.retained_media_id else "preparing", now
                    )
            if report.progress or report.result:
                if (
                    job.command
                    and job.command.acknowledged_at is None
                    and job.command.invalidated_at is None
                ):
                    raise CaptureError("Command acknowledgment required before execution")
                if job.desired_state != "running" or job.status in {
                    "failed",
                    "awaiting_user_action",
                }:
                    raise CaptureError("Execution blocked by desired state")
                if job.status == "retrying":
                    if job.next_retry_at and job.next_retry_at > now:
                        raise CaptureError("Backend retry deadline has not elapsed")
                    self._transition(
                        job, "uploading" if job.retained_media_id else "preparing", now
                    )
                    save = True
                if report.progress:
                    progress = report.progress
                    if progress.stage == "downloaded" and not job.retained_media_id:
                        raise CaptureError("Download completion result required")
                    if progress.stage == "uploading" and not job.retained_media_id:
                        raise CaptureError("Complete download required before upload")
                    previous = job.progress
                    if (
                        previous
                        and progress.stage == previous.stage
                        and (
                            progress.download.bytes < previous.download.bytes
                            or progress.upload.bytes < previous.upload.bytes
                        )
                    ):
                        raise CaptureError("Progress cannot move backwards within a stage")
                    save |= job.status != progress.stage
                    self._transition(job, progress.stage, now)
                    if (
                        save
                        or now - job.progress_saved_at
                        >= self.settings.stream_progress_persist_seconds
                    ):
                        job.progress = progress
                        job.progress_saved_at = now
                        save = True
                if report.result:
                    self._result(tx, job, report, now)
                    save = True
            # Heartbeats are bounded independently from progress writes.
            if (
                save
                or now - worker.last_heartbeat_at
                >= self.settings.capture_heartbeat_interval_seconds
            ):
                if job.lease_expires_at is not None:
                    job.lease_expires_at = now + self.settings.capture_lease_timeout_seconds
                    worker.last_heartbeat_at = now
                    worker.lease_expires_at = job.lease_expires_at
                    tx.upsert_worker(worker, now=now)
                tx.save_stream(job)
            return self._instructions(job)

    @staticmethod
    def _ack(job: StreamJob, report: StreamReport, now: float) -> None:
        command = job.command
        if (
            command is None
            or command.invalidated_at is not None
            or command.id != report.command_id
            or command.assignment_generation != report.assignment_generation
        ):
            raise CaptureError("Obsolete command acknowledgment")
        command.acknowledged_at = command.acknowledged_at or now

    def _result(
        self, tx: StreamTransaction, job: StreamJob, report: StreamReport, now: float
    ) -> None:
        if report.result == "download_complete":
            if (
                job.status in {"downloaded", "uploading"}
                and job.retained_media_id == report.retained_media_id
            ):
                return
            if job.status != "downloading":
                raise CaptureError("Download result requires downloading stage")
            self._transition(job, "downloaded", now)
            job.readiness_wait_started_at = None
            job.readiness_deadline_at = None
            job.readiness_check_count = 0
            job.next_retry_at = None
            job.failure_reason = None
            job.retained_media_id = report.retained_media_id
            job.media_installation_id = job.assigned_installation_id
        elif report.result == "upload_complete":
            raise CaptureError("Worker result cannot certify durable media receipt")
        elif report.result in {"failure", "media_missing"}:
            if report.result == "media_missing":
                job.retained_media_id = None
                job.media_installation_id = None
            reason = report.failure_reason or "media_missing"
            if reason in READINESS_REASONS and not job.retained_media_id and not job.receipt_id:
                self._defer_readiness(job, reason, now)
                self._release(tx, job, now)
            else:
                self._retry(job, reason, now)
            if job.progress and job.retained_media_id:
                job.progress = job.progress.model_copy(
                    update={
                        "stage": "downloaded",
                        "upload": TransferProgress(),
                        "stage_elapsed_seconds": None,
                        "estimated_remaining_seconds": None,
                    }
                )
            else:
                job.progress = None
            if job.status in {"failed", "awaiting_user_action"}:
                self._release(tx, job, now)

    def validate_upload(
        self, job_id: str, installation: str, worker_id: str, generation: int
    ) -> StreamJob:
        """Check live authority on every streamed write and before publication."""
        with self.repository.stream_transaction() as tx:
            record = tx.session.get(CaptureInstallationRecord, installation)
            if record is None or record.status != "connected":
                raise CaptureError("Extension connection has been revoked", 401)
            job = tx.stream_job(job_id)
            self._identity(job, installation, worker_id)
            if job.assignment_generation != generation or job.desired_state != "running":
                raise CaptureError("Upload assignment paused, cancelled or superseded")
            if job.receipt_id:
                return job
            self._assignment(tx, job, installation, worker_id, generation, time.time())
            if job.status != "uploading" or not job.retained_media_id:
                raise CaptureError("Backend has not authorized this upload")
            if job.command and not job.command.acknowledged_at and not job.command.invalidated_at:
                raise CaptureError("Command acknowledgment required before upload")
            return job

    def acknowledge_media_receipt(
        self,
        job_id: str,
        installation: str,
        worker_id: str,
        generation: int,
        receipt_id: str,
        verified_size: int | None = None,
    ) -> StreamJob:
        """Internal transfer integration boundary, called only AFTER durable verified publication.

        No REST route exposes this authority. The transfer service must verify the
        full artifact, fsync/atomically publish it and persist an idempotent receipt first.
        """
        if not receipt_id:
            raise CaptureError("Durable receipt identity required")
        now = time.time()
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            self._identity(job, installation, worker_id)
            if job.receipt_id == receipt_id and job.assignment_generation == generation:
                return job
            record = tx.session.get(CaptureInstallationRecord, installation)
            if record is None or record.status != "connected":
                raise CaptureError("Extension connection has been revoked", 401)
            self._assignment(tx, job, installation, worker_id, generation, now)
            if job.status != "uploading" or job.desired_state != "running":
                raise CaptureError("Media receipt requires an active upload")
            self._transition(job, "uploaded", now)
            job.receipt_id = receipt_id
            if job.progress and verified_size is not None:
                job.progress.upload = TransferProgress(
                    bytes=verified_size, total_bytes=verified_size
                )
            self._release(tx, job, now)
            tx.save_stream(job)
            return job

    def reconcile_media_receipt(
        self,
        job_id: str,
        installation: str,
        worker_id: str,
        generation: int,
        receipt_id: str,
        verified_size: int,
    ) -> None:
        """Startup-only authority for a fully reverified durable backend receipt.

        Expired leases cannot invalidate already published media. This boundary is not
        exposed to workers; live uploads still require the current generation and lease.
        Paused/failed/cancelled jobs retain their control state and recoverable media.
        """
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            self._identity(job, installation, worker_id)
            record = tx.session.get(CaptureInstallationRecord, installation)
            if record is None or record.status != "connected":
                raise CaptureError("Extension connection has been revoked", 401)
            if generation > job.assignment_generation or job.receipt_id not in {None, receipt_id}:
                raise CaptureError("Receipt assignment conflicts with stored job")
            if job.status not in {"uploading", "retrying", "paused", "failed", "cancelled"}:
                raise CaptureError("Job is not eligible for durable receipt recovery")
            job.receipt_id = receipt_id
            job.next_retry_at = None
            if job.progress:
                job.progress.upload = TransferProgress(
                    bytes=verified_size, total_bytes=verified_size
                )
            self._release(tx, job, time.time())
            if job.desired_state == "running" and job.status not in {"failed", "cancelled"}:
                # Internal recovery restores a completed upload, not worker execution rights.
                job.status = "uploaded"
                job.failure_reason = None
            elif job.desired_state == "paused":
                job.status = "paused"
                job.suspended_stage = "uploaded"
                if job.command and job.command.action == "pause":
                    job.command.acknowledged_at = job.command.acknowledged_at or time.time()
            job.updated_at = time.time()
            tx.save_stream(job)
