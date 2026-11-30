"""Local Chrome capture orchestration, worker leases, retries, and PDF generation."""

import hashlib
import logging
import secrets
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

from app.core.config import Settings
from app.domain.capture import (
    ACTIVE_WORKER_JOB_STATUSES,
    UNFINISHED_JOB_STATUSES,
    BulkJobSkipItem,
    CaptureError,
    CaptureFrame,
    CaptureInstructionsResponse,
    CaptureJob,
    CaptureRequest,
    CreateCaptureJobsRequest,
    CreateCaptureJobsResponse,
    CreatePairingRequest,
    CreatePairingResponse,
    ExtensionInstallationView,
    ExtensionsOverviewResponse,
    PairingRequestView,
    PollPairingRequest,
    PollPairingResponse,
    ReportFailureRequest,
    WorkerClaimResponse,
    WorkerHeartbeatRequest,
    WorkerRegistrationResponse,
    WorkerState,
    generate_schedule,
    validate_job_transition,
)
from app.domain.capture_dashboard import CaptureDashboardSettings, ScreenshotItem, ScreenshotPage
from app.domain.pdfs import PdfConfig, PdfDocumentMetadata, PdfError, PdfImageInput
from app.infrastructure.capture_images import (
    durable_replace,
    jpeg_dimensions,
    publish_bytes,
    validate_supported_resolution,
    verify_jpeg_file,
)
from app.infrastructure.models import AppSettingRecord
from app.infrastructure.pdf_generator import PyMuPdfGenerator, validate_pdf_file
from app.repositories.capture import CaptureRepository, CaptureTransaction
from app.repositories.pdfs import PdfRepository
from app.repositories.videos import VideoRepository
from app.services.capture_recovery import (
    compute_retry_update,
    inspect_job_frames,
    retry_delay,
    select_instruction_batch,
)
from app.services.capture_storage import restore_frames, restore_timestamp, verify_archive
from app.services.exclusion import VideoExclusionService

if TYPE_CHECKING:
    from app.services.stream_processing import StreamProcessingService

logger = logging.getLogger("app.capture")


class CaptureService:
    def __init__(
        self,
        repository: CaptureRepository,
        settings: Settings,
        generator: PyMuPdfGenerator,
        *,
        videos: VideoRepository | None = None,
        pdfs: PdfRepository | None = None,
        exclusion: VideoExclusionService | None = None,
    ) -> None:
        self.stream_processing: StreamProcessingService | None = None
        self.repository = repository
        self.processing_max = settings.stream_processing_limit
        self.settings = settings
        self.root = (settings.storage_dir / "chrome-capture-poc").resolve()
        self.generator = generator
        self.videos = videos
        self.pdfs = pdfs
        self.exclusion = exclusion
        self._pdf_lock = threading.Lock()
        self._pdf_executor = ThreadPoolExecutor(
            max_workers=self.settings.capture_pdf_concurrent_limit,
            thread_name_prefix="capture-pdf",
        )
        self._pdf_futures: dict[str, Future[None]] = {}
        self._pdf_cancellations: dict[str, threading.Event] = {}
        self._shutting_down = False

    def load_dashboard_settings(self) -> None:
        with self.repository.sessions() as session:
            saved = session.get(AppSettingRecord, "capture_dashboard_settings")
            if saved is not None:
                config = CaptureDashboardSettings.model_validate_json(saved.value_json)
                self.settings.capture_concurrent_limit = min(
                    config.concurrent_videos, self.settings.capture_max_workers
                )
                self.settings.stream_processing_limit = min(
                    config.processing_jobs
                    if "processing_jobs" in config.model_fields_set
                    else self.processing_max,
                    self.processing_max,
                )
                self.settings.capture_interval_seconds = config.interval_seconds

    def dashboard_settings(self) -> CaptureDashboardSettings:
        return CaptureDashboardSettings(
            concurrent_videos=self.settings.capture_concurrent_limit,
            interval_seconds=self.settings.capture_interval_seconds,
            processing_jobs=self.settings.stream_processing_limit,
            processing_max=self.processing_max,
            acquisition_max=self.settings.capture_max_workers,
        )

    def save_dashboard_settings(self, config: CaptureDashboardSettings) -> CaptureDashboardSettings:
        if "processing_jobs" not in config.model_fields_set:
            config.processing_jobs = self.settings.stream_processing_limit
        if config.processing_jobs > self.processing_max:
            raise CaptureError("Processing capacity exceeds STREAM_PROCESSING_LIMIT", 422)
        if config.concurrent_videos > self.settings.capture_max_workers:
            raise CaptureError("Concurrency exceeds configured maximum worker slots", 422)
        with self.repository.transaction() as tx:
            saved = tx.session.get(AppSettingRecord, "capture_dashboard_settings")
            if saved is None:
                tx.session.add(
                    AppSettingRecord(
                        key="capture_dashboard_settings", value_json=config.model_dump_json()
                    )
                )
            else:
                saved.value_json = config.model_dump_json()
        self.settings.capture_concurrent_limit = config.concurrent_videos
        self.settings.capture_interval_seconds = config.interval_seconds
        self.settings.stream_processing_limit = config.processing_jobs
        return self.dashboard_settings()

    def shutdown(self) -> None:
        self._shutting_down = True
        self._pdf_executor.shutdown(wait=True)

    @staticmethod
    def token_hash(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    def _job_dir(self, job_id: str) -> Path:
        try:
            normalized = str(UUID(job_id))
        except ValueError as exc:
            raise CaptureError("Invalid capture job ID", 422) from exc
        candidate = (self.root / normalized).resolve()
        if candidate.parent != self.root:
            raise CaptureError("Invalid capture job path", 400)
        return candidate

    def _frame_path(self, job_id: str, timestamp: int) -> Path:
        return self._job_dir(job_id) / f"{timestamp}.jpg"

    def _pdf_file_path(self, job_id: str) -> Path:
        return self._job_dir(job_id) / "capture.pdf"

    def _is_excluded(self, title: str, video_db_id: int | None = None) -> tuple[bool, str | None]:
        if video_db_id is not None and self.videos is not None:
            video = self.videos.get_by_id(video_db_id)
            if video is not None and video.is_excluded:
                reasons = ", ".join(video.excluded_keywords)
                return (
                    True,
                    f"Video excluded by keywords: {reasons}" if reasons else "Video excluded",
                )
        if self.exclusion is not None:
            match = self.exclusion.classify_title(title)
            if match.excluded:
                reasons = ", ".join(match.matched_keywords)
                return True, f"Video excluded by keywords: {reasons}"
        return False, None

    def _has_valid_completed_pdf(
        self, tx: CaptureTransaction, youtube_video_id: str, video_db_id: int | None
    ) -> bool:
        for existing in tx.jobs(youtube_video_id=youtube_video_id):
            if existing.pdf_size > 0:
                pdf_path = self._pdf_file_path(existing.id)
                if pdf_path.is_file() and pdf_path.stat().st_size > 0:
                    try:
                        frames = tx.frames(existing.id)
                        expected_dims = [(f.width, f.height) for f in frames]
                        if expected_dims:
                            validate_pdf_file(pdf_path, expected_dims)
                        return True
                    except PdfError:
                        continue
        if video_db_id is not None and self.pdfs is not None:
            pdf_state = self.pdfs.get(video_db_id)
            if pdf_state.status == "generated" and pdf_state.pdf_path:
                candidate = Path(pdf_state.pdf_path)
                if candidate.is_file() and candidate.stat().st_size > 0:
                    return True
        return False

    def _refresh_job_state(self, tx: CaptureTransaction, job: CaptureJob) -> CaptureJob:
        if job.screenshots_archived:
            return job
        frames = tx.frames(job.id)
        completeness = inspect_job_frames(job, frames, self._job_dir(job.id))
        job.captured = completeness.valid_committed
        job.missing_timestamps = completeness.missing_timestamps
        job.progress_percent = completeness.progress_percent
        job.retry_states = tx.retry_states(job.id)
        return job

    def _release_worker_assignment(
        self, tx: CaptureTransaction, job: CaptureJob, *, now: float, worker_status: str = "idle"
    ) -> None:
        if job.assigned_installation_id and job.assigned_worker_id:
            worker = tx.get_worker(job.assigned_installation_id, job.assigned_worker_id)
            if worker is not None and worker.assigned_job_id == job.id:
                worker.assigned_job_id = None
                worker.lease_expires_at = None
                worker.status = worker_status  # type: ignore[assignment]
                tx.upsert_worker(worker, now=now)
        # Retain the last assignment identity for read-only terminal instructions.
        # A cleared lease still rejects every heartbeat, upload and mutation.
        job.lease_expires_at = None

    def _recover_expired_leases(self, tx: CaptureTransaction, now: float) -> int:
        recovered = 0
        for worker in tx.expired_workers(now):
            job_id = worker.assigned_job_id
            worker.assigned_job_id = None
            worker.lease_expires_at = None
            worker.status = "offline"
            worker.last_error = "Worker lease expired"
            tx.upsert_worker(worker, now=now)
            if job_id is None:
                continue
            try:
                job = tx.job(None, job_id)
            except CaptureError:
                continue
            if job.status in ACTIVE_WORKER_JOB_STATUSES:
                job.assigned_installation_id = None
                job.assigned_worker_id = None
                job.lease_expires_at = None
                job.status = "queued"
                job.message = "Worker lease expired; returned to queue for missing frames"
                job.updated_at = now
                self._refresh_job_state(tx, job)
                tx.save(None, job)
                recovered += 1
        return recovered

    def recover_on_startup(self) -> dict[str, int]:
        now = time.time()
        recovered_leases = 0
        recovered_pdfs = 0
        recovered_orphans = 0
        jobs_to_resume_pdf: list[str] = []
        with self.repository.transaction() as tx:
            recovered_leases = self._recover_expired_leases(tx, now)
            for job in tx.jobs():
                if job.status == "generating_pdf":
                    self._release_worker_assignment(tx, job, now=now)
                    frames = sorted(tx.frames(job.id), key=lambda f: f.timestamp)
                    completeness = inspect_job_frames(job, frames, self._job_dir(job.id))
                    if completeness.missing_timestamps:
                        job.status = "failed"
                        job.message = (
                            "PDF generation was interrupted and stored screenshots are missing; "
                            "recapture missing frames"
                        )
                        job.updated_at = now
                        self._refresh_job_state(tx, job)
                        tx.save(None, job)
                    else:
                        jobs_to_resume_pdf.append(job.id)
                    recovered_pdfs += 1
                elif job.status in ACTIVE_WORKER_JOB_STATUSES and (
                    job.assigned_worker_id is not None or job.assigned_installation_id is not None
                ):
                    worker = (
                        tx.get_worker(job.assigned_installation_id, job.assigned_worker_id)
                        if job.assigned_installation_id and job.assigned_worker_id
                        else None
                    )
                    if worker is None or worker.assigned_job_id != job.id:
                        job.assigned_installation_id = None
                        job.assigned_worker_id = None
                        job.lease_expires_at = None
                        job.status = "queued"
                        job.message = "Recovered orphaned active job on backend startup"
                        job.updated_at = now
                        self._refresh_job_state(tx, job)
                        tx.save(None, job)
                        recovered_orphans += 1
        for job_id in jobs_to_resume_pdf:
            self._enqueue_pdf_generation(job_id)
        return {
            "recovered_leases": recovered_leases,
            "recovered_pdfs": recovered_pdfs,
            "recovered_orphans": recovered_orphans,
        }

    def authenticate(self, token: str) -> str:
        with self.repository.transaction() as tx:
            return tx.owner(
                self.token_hash(token),
                seen_interval_seconds=self.settings.capture_heartbeat_interval_seconds,
            )

    def create_pairing_request(self, payload: CreatePairingRequest) -> CreatePairingResponse:
        now = time.time()
        request_id = secrets.token_urlsafe(24)
        expires_at = now + self.settings.capture_pairing_ttl_seconds
        secret_hash = self.token_hash(payload.secret)
        with self.repository.transaction() as tx:
            tx.create_pairing_request(
                request_id=request_id,
                installation_id=str(payload.installation_id),
                secret_hash=secret_hash,
                label=payload.label,
                created_at=now,
                expires_at=expires_at,
            )
        logger.info("Extension pairing request created", extra={"job_id": request_id})
        return CreatePairingResponse(request_id=request_id, expires_at=expires_at)

    def poll_pairing_request(
        self, request_id: str, payload: PollPairingRequest
    ) -> PollPairingResponse:
        now = time.time()
        provided_hash = self.token_hash(payload.secret)
        with self.repository.transaction() as tx:
            record = tx.get_pairing_request(request_id)
            if record is None:
                raise CaptureError("Pairing request not found", 404)
            if not secrets.compare_digest(provided_hash.encode(), record.secret_hash.encode()):
                raise CaptureError("Invalid pairing verification secret", 401)
            if record.status == "completed":
                raise CaptureError("Pairing request has already been claimed", 409)
            if record.status in ("pending", "approved") and now > record.expires_at:
                record.status = "expired"
                return PollPairingResponse(status="expired", expires_at=record.expires_at)
            if record.status == "pending":
                return PollPairingResponse(status="pending", expires_at=record.expires_at)
            if record.status in ("rejected", "expired"):
                return PollPairingResponse(
                    status=record.status,
                    expires_at=record.expires_at,
                )
            if record.status == "approved":
                token = secrets.token_urlsafe(32)
                tx.register(
                    record.installation_id,
                    self.token_hash(token),
                    label=record.label,
                )
                record.status = "completed"
                logger.info(
                    "Extension pairing completed",
                    extra={"job_id": record.installation_id},
                )
                return PollPairingResponse(
                    status="approved",
                    expires_at=record.expires_at,
                    token=token,
                )
            raise CaptureError(f"Unsupported pairing request state: {record.status}", 409)

    def _decide_pairing_request(self, request_id: str, decision: str) -> PairingRequestView:
        now = time.time()
        with self.repository.transaction() as tx:
            record = tx.get_pairing_request(request_id)
            if record is None:
                raise CaptureError("Pairing request not found", 404)
            if record.status == "pending" and now > record.expires_at:
                record.status = "expired"
                raise CaptureError("Pairing request has expired", 409)
            if record.status != "pending":
                raise CaptureError(
                    f"Pairing request cannot be {decision} from status {record.status}",
                    409,
                )
            record.status = decision
            record.decided_at = now
            return tx.to_pairing_request_view(record)

    def approve_pairing_request(self, request_id: str) -> PairingRequestView:
        view = self._decide_pairing_request(request_id, "approved")
        logger.info("Extension pairing approved", extra={"job_id": request_id})
        return view

    def reject_pairing_request(self, request_id: str) -> PairingRequestView:
        view = self._decide_pairing_request(request_id, "rejected")
        logger.info("Extension pairing rejected", extra={"job_id": request_id})
        return view

    def list_extensions_overview(self) -> ExtensionsOverviewResponse:
        now = time.time()
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, now)
            pending = tx.list_pending_pairing_requests(now)
            installations = tx.list_installations()
            workers = tx.list_all_workers()
            workers_by_inst: dict[str, list[WorkerState]] = {}
            for w in workers:
                workers_by_inst.setdefault(w.installation_id, []).append(w)

            extensions: list[ExtensionInstallationView] = []
            for inst in installations:
                inst_workers = workers_by_inst.get(inst.id, [])
                active_count = sum(
                    1
                    for w in inst_workers
                    if w.status in {"assigned", "capturing"}
                    and w.last_heartbeat_at > now - self.settings.capture_lease_timeout_seconds
                )
                last_hb = max(
                    (w.last_heartbeat_at for w in inst_workers),
                    default=inst.last_seen_at,
                )
                extensions.append(
                    ExtensionInstallationView(
                        installation_id=inst.id,
                        label=inst.label,
                        status=tx.installation_status(inst),
                        created_at=inst.created_at,
                        last_seen_at=inst.last_seen_at,
                        revoked_at=inst.revoked_at,
                        active_worker_count=active_count,
                        last_heartbeat_at=last_hb,
                    )
                )
            return ExtensionsOverviewResponse(
                pending_requests=pending,
                extensions=extensions,
            )

    def revoke_installation(self, installation_id: str) -> ExtensionInstallationView:
        now = time.time()
        with self.repository.transaction() as tx:
            inst = tx.get_installation(installation_id)
            if inst is None:
                raise CaptureError("Extension installation not found", 404)
            inst.status = "revoked"
            inst.revoked_at = now
            workers = tx.list_workers(installation_id)
            for worker in workers:
                if worker.assigned_job_id is not None:
                    from app.infrastructure.capture_models import CaptureJobRecord

                    row = tx.session.get(CaptureJobRecord, worker.assigned_job_id)
                    # Clearing a stream worker makes its controller invalidate the generation.
                    if row is None or row.processing_mode == "canvas":
                        job = tx.job(None, worker.assigned_job_id)
                        if job.status in ("assigned", "capturing", "retrying"):
                            job.status = "queued"
                            job.assigned_installation_id = None
                            job.assigned_worker_id = None
                            job.lease_expires_at = None
                            job.updated_at = now
                            job.message = "Extension connection revoked; re-queued"
                            tx.save(None, job)
                worker.assigned_job_id = None
                worker.status = "offline"
                worker.lease_expires_at = None
                worker.last_error = "Extension connection revoked"
                tx.upsert_worker(worker, now=now)
            logger.info("Extension installation revoked", extra={"job_id": installation_id})
            return ExtensionInstallationView(
                installation_id=inst.id,
                label=inst.label,
                status=tx.installation_status(inst),
                created_at=inst.created_at,
                last_seen_at=inst.last_seen_at,
                revoked_at=inst.revoked_at,
                active_worker_count=0,
                last_heartbeat_at=max(
                    (w.last_heartbeat_at for w in workers),
                    default=inst.last_seen_at,
                ),
            )

    def create_jobs(self, request: CreateCaptureJobsRequest) -> CreateCaptureJobsResponse:
        """Queue one or more videos into the persistent backend capture queue."""
        interval = request.interval_seconds or self.settings.capture_interval_seconds
        created: list[CaptureJob] = []
        skipped: list[BulkJobSkipItem] = []
        seen_yt_ids: set[str] = set()

        with self.repository.transaction() as tx:
            for spec in request.videos:
                identifier = str(spec.video_db_id or spec.youtube_video_id)
                video_entity = None
                if self.videos is not None:
                    if spec.video_db_id is not None:
                        video_entity = self.videos.get_by_id(spec.video_db_id)
                    elif spec.youtube_video_id is not None:
                        video_entity = self.videos.find_by_youtube_id(spec.youtube_video_id)

                if spec.video_db_id is not None and video_entity is None:
                    skipped.append(BulkJobSkipItem(identifier=identifier, reason="video_not_found"))
                    continue

                yt_id = video_entity.youtube_video_id if video_entity else spec.youtube_video_id
                title = video_entity.title if video_entity else spec.title
                duration = (
                    float(video_entity.duration_seconds)
                    if video_entity is not None
                    else spec.duration
                )
                video_db_id = video_entity.id if video_entity is not None else spec.video_db_id

                if not yt_id or not title or duration is None or duration <= 0:
                    skipped.append(
                        BulkJobSkipItem(identifier=identifier, reason="missing_or_invalid_metadata")
                    )
                    continue

                if yt_id in seen_yt_ids:
                    skipped.append(BulkJobSkipItem(identifier=yt_id, reason="duplicate_in_request"))
                    continue
                seen_yt_ids.add(yt_id)

                excluded, _ = self._is_excluded(title, video_db_id)
                if excluded:
                    skipped.append(BulkJobSkipItem(identifier=yt_id, reason="excluded_by_keyword"))
                    continue

                existing_jobs = tx.jobs(youtube_video_id=yt_id)
                if any(j.status in UNFINISHED_JOB_STATUSES for j in existing_jobs):
                    skipped.append(
                        BulkJobSkipItem(identifier=yt_id, reason="duplicate_unfinished_job")
                    )
                    continue

                if not request.regenerate and self._has_valid_completed_pdf(tx, yt_id, video_db_id):
                    skipped.append(
                        BulkJobSkipItem(identifier=yt_id, reason="valid_completed_pdf_exists")
                    )
                    continue

                capture_req = CaptureRequest(
                    request_id=uuid4(),
                    video_id=yt_id,
                    title=title,
                    duration=duration,
                    authorized=True,
                    interval_seconds=interval,
                    timestamps=spec.timestamps,
                )
                schedule = (
                    sorted(spec.timestamps)
                    if spec.timestamps is not None
                    else generate_schedule(duration, interval)
                )
                now = time.time()
                job = CaptureJob(
                    id=str(uuid4()),
                    request=capture_req,
                    video_db_id=video_db_id,
                    interval_seconds=interval,
                    status="queued",
                    timestamps=schedule,
                    missing_timestamps=list(schedule),
                    progress_percent=0.0,
                    created_at=now,
                    updated_at=now,
                )
                tx.save(None, job)
                created.append(job)
                logger.info("Capture job queued", extra={"job_id": job.id})
        return CreateCaptureJobsResponse(created=created, skipped=skipped)

    def reconcile_worker_leases(self) -> None:
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, time.time())

    def jobs(self, owner: str | None = None, *, status: str | None = None) -> list[CaptureJob]:
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, time.time())
            return tx.jobs(owner, status=status)

    def get(self, owner: str | None, job_id: str) -> CaptureJob:
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, time.time())
            return tx.job(owner, job_id)

    def register_worker(self, installation_id: str, worker_id: str) -> WorkerRegistrationResponse:
        now = time.time()
        with self.repository.transaction() as tx:
            existing = tx.get_worker(installation_id, worker_id)
            if existing is None:
                current_workers = tx.list_workers(installation_id)
                if len(current_workers) >= self.settings.capture_max_workers:
                    raise CaptureError("Maximum worker slots reached for this installation", 409)
                worker = WorkerState(
                    installation_id=installation_id,
                    worker_id=worker_id,
                    assigned_job_id=None,
                    status="idle",
                    last_heartbeat_at=now,
                    lease_expires_at=None,
                    assignment_generation=0,
                    last_error=None,
                )
            else:
                existing.last_heartbeat_at = now
                if existing.status == "offline":
                    existing.status = "idle"
                worker = existing
            tx.upsert_worker(worker, now=now)
        return WorkerRegistrationResponse(
            worker=worker,
            heartbeat_interval_seconds=self.settings.capture_heartbeat_interval_seconds,
            lease_timeout_seconds=self.settings.capture_lease_timeout_seconds,
        )

    def list_workers(self, installation_id: str | None = None) -> list[WorkerState]:
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, time.time())
            workers = tx.list_workers(installation_id)
            assigned_ids = [worker.assigned_job_id for worker in workers if worker.assigned_job_id]
            from sqlalchemy import select

            from app.infrastructure.capture_models import CaptureJobRecord

            jobs = {
                job.id: job
                for job in (
                    CaptureJob.model_validate_json(payload)
                    for payload in tx.session.scalars(
                        select(CaptureJobRecord.payload).where(
                            CaptureJobRecord.id.in_(assigned_ids),
                            CaptureJobRecord.processing_mode == "canvas",
                        )
                    )
                )
            }
            for worker in workers:
                if (
                    worker.last_heartbeat_at
                    < time.time() - self.settings.capture_lease_timeout_seconds
                ):
                    worker.status = "offline"
                job = jobs.get(worker.assigned_job_id or "")
                if job:
                    worker.video_title = job.request.title
                    worker.current_timestamp = max(job.captured, default=None)
                    worker.captured_count = len(job.captured)
                    worker.expected_count = len(job.timestamps)
            return workers

    def claim_job(
        self,
        installation_id: str,
        worker_id: str,
        *,
        reported_duration: float | None = None,
    ) -> WorkerClaimResponse:
        now = time.time()
        lease_timeout = float(self.settings.capture_lease_timeout_seconds)
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, now)
            worker = tx.get_worker(installation_id, worker_id)
            if worker is None:
                raise CaptureError("Worker is not registered", 404)

            if worker.assigned_job_id is not None:
                existing_job = tx.job(None, worker.assigned_job_id)
                if existing_job.status in ACTIVE_WORKER_JOB_STATUSES:
                    self._refresh_job_state(tx, existing_job)
                    return WorkerClaimResponse(
                        assigned=True,
                        job=existing_job,
                        assignment_generation=existing_job.assignment_generation,
                        lease_expires_at=existing_job.lease_expires_at,
                        missing_timestamps=existing_job.missing_timestamps,
                    )

            active_count = tx.active_job_count()
            if active_count >= self.settings.capture_concurrent_limit:
                return WorkerClaimResponse(assigned=False, reason="concurrency_limit_reached")

            for candidate in tx.queued_candidates():
                if (
                    candidate.startup_next_retry_at is not None
                    and candidate.startup_next_retry_at > now
                ):
                    continue
                excluded, reason = self._is_excluded(candidate.request.title, candidate.video_db_id)
                if excluded:
                    candidate.status = "failed"
                    candidate.message = reason or "Excluded by keyword rule"
                    candidate.updated_at = now
                    tx.save(None, candidate)
                    continue

                if (
                    reported_duration is not None
                    and abs(reported_duration - candidate.request.duration) > 5.0
                ):
                    raise CaptureError(
                        "Reported playback duration does not match stored video metadata", 422
                    )

                candidate.assignment_generation += 1
                candidate.status = "assigned"
                candidate.assigned_installation_id = installation_id
                candidate.assigned_worker_id = worker_id
                candidate.lease_expires_at = now + lease_timeout
                candidate.updated_at = now
                self._refresh_job_state(tx, candidate)
                tx.save(None, candidate)

                worker.assigned_job_id = candidate.id
                worker.status = "assigned"
                worker.assignment_generation = candidate.assignment_generation
                worker.lease_expires_at = candidate.lease_expires_at
                worker.last_heartbeat_at = now
                worker.last_error = None
                tx.upsert_worker(worker, now=now)

                logger.info(
                    "Job claimed by worker",
                    extra={"job_id": candidate.id, "worker_id": worker_id},
                )
                return WorkerClaimResponse(
                    assigned=True,
                    job=candidate,
                    assignment_generation=candidate.assignment_generation,
                    lease_expires_at=candidate.lease_expires_at,
                    missing_timestamps=candidate.missing_timestamps,
                )

            return WorkerClaimResponse(assigned=False, reason="no_queued_jobs")

    def heartbeat(
        self, installation_id: str, worker_id: str, req: WorkerHeartbeatRequest
    ) -> WorkerState:
        now = time.time()
        lease_timeout = float(self.settings.capture_lease_timeout_seconds)
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, now)
            worker = tx.get_worker(installation_id, worker_id)
            if worker is None:
                raise CaptureError("Worker is not registered", 404)

            if req.job_id is not None:
                if (
                    worker.assigned_job_id != req.job_id
                    or worker.assignment_generation != req.assignment_generation
                ):
                    raise CaptureError("Worker assignment expired or superseded", 409)
                job = tx.job(None, req.job_id)
                if (
                    job.assigned_installation_id != installation_id
                    or job.assigned_worker_id != worker_id
                    or job.assignment_generation != req.assignment_generation
                    or job.lease_expires_at is None
                    or job.lease_expires_at < now
                ):
                    raise CaptureError("Job assignment expired or superseded", 409)
                job.lease_expires_at = now + lease_timeout
                if req.status == "capturing" and job.status in {"assigned", "retrying"}:
                    validate_job_transition(job.status, "capturing")
                    job.status = "capturing"
                job.updated_at = now
                tx.save(None, job)
                worker.lease_expires_at = job.lease_expires_at

            worker.last_heartbeat_at = now
            if req.status is not None:
                worker.status = req.status
            elif worker.assigned_job_id is None and worker.status == "offline":
                worker.status = "idle"
            tx.upsert_worker(worker, now=now)
            return worker

    def get_instructions(
        self,
        installation_id: str,
        worker_id: str,
        job_id: str,
        assignment_generation: int,
    ) -> CaptureInstructionsResponse:
        now = time.time()
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, now)
            job = tx.job(None, job_id)
            released = (
                job.status not in ACTIVE_WORKER_JOB_STATUSES
                and job.assigned_installation_id == installation_id
                and job.assigned_worker_id == worker_id
                and job.assignment_generation == assignment_generation
            )
            if not released:
                self._assert_worker_ownership(
                    job, installation_id, worker_id, assignment_generation, now
                )
            self._refresh_job_state(tx, job)
            batch, next_retry = select_instruction_batch(
                job.missing_timestamps,
                tx.retry_states(job_id),
                now=now,
                batch_size=self.settings.capture_instruction_batch_size,
            )
            if released:
                batch = []
                next_retry = None
            return CaptureInstructionsResponse(
                job_id=job.id,
                worker_id=worker_id,
                assignment_generation=job.assignment_generation,
                youtube_video_id=job.request.video_id,
                status=job.status,
                total_timestamps=len(job.timestamps),
                committed_count=len(job.captured),
                missing_timestamps=job.missing_timestamps,
                assigned_batch=batch,
                next_retry_at=next_retry,
            )

    def _assert_worker_ownership(
        self,
        job: CaptureJob,
        installation_id: str,
        worker_id: str,
        assignment_generation: int | None,
        now: float,
    ) -> None:
        if (
            job.assigned_installation_id != installation_id
            or job.assigned_worker_id != worker_id
            or job.assignment_generation != assignment_generation
            or job.lease_expires_at is None
            or job.lease_expires_at < now
        ):
            raise CaptureError("Worker assignment expired or superseded", 409)

    def upload(self, owner: str, job_id: str, frame: CaptureFrame, data: bytes) -> CaptureFrame:
        if len(data) > self.settings.capture_max_upload_bytes:
            raise CaptureError("Screenshot exceeds configured upload limit", 413)
        dimensions = jpeg_dimensions(data, self.settings.capture_max_pixels)
        if dimensions != (frame.width, frame.height):
            raise CaptureError("Screenshot dimensions do not match metadata", 422)
        validate_supported_resolution(frame.width, frame.height)
        tolerance = self.settings.capture_timestamp_tolerance_seconds
        if abs(frame.actual_time - frame.timestamp) > tolerance:
            raise CaptureError("Screenshot timestamp does not match requested seek", 422)

        frame.sha256 = hashlib.sha256(data).hexdigest()
        frame.size = len(data)
        now = time.time()

        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, now)
            job = tx.job(None if frame.worker_id is not None else owner, job_id)
            if frame.reported_duration is not None and (
                abs(frame.reported_duration - job.request.duration) > 5.0
            ):
                raise CaptureError(
                    "Reported playback duration does not match stored video metadata", 422
                )
            if frame.worker_id is not None:
                self._assert_worker_ownership(
                    job, owner, frame.worker_id, frame.assignment_generation, now
                )
            if frame.timestamp not in job.timestamps:
                raise CaptureError("Timestamp is outside the capture schedule", 422)

            path = self._frame_path(job.id, frame.timestamp)
            existing_frames = {f.timestamp: f for f in tx.frames(job_id)}
            existing = existing_frames.get(frame.timestamp)
            if existing is not None:
                if existing.sha256 == frame.sha256:
                    if not verify_jpeg_file(path, frame.sha256):
                        publish_bytes(path, data)
                    return existing
                if not frame.replace_existing:
                    raise CaptureError("Conflicting screenshot for an existing timestamp", 409)

            if job.status not in {"assigned", "capturing", "retrying"}:
                raise CaptureError("Job must be capturing before accepting a new screenshot")
            if job.status in {"assigned", "retrying"}:
                job.status = "capturing"

            publish_bytes(path, data)
            tx.add_frame(job_id, frame)
            tx.delete_retry_state(job_id, frame.timestamp)
            job.updated_at = now
            self._refresh_job_state(tx, job)
            tx.save(None, job)
            logger.info("Screenshot stored", extra={"job_id": job_id, "timestamp": frame.timestamp})
        return frame

    def report_failure(self, owner: str, job_id: str, req: ReportFailureRequest) -> CaptureJob:
        now = time.time()
        with self.repository.transaction() as tx:
            self._recover_expired_leases(tx, now)
            job = tx.job(None if req.worker_id is not None else owner, job_id)
            if req.worker_id is not None:
                self._assert_worker_ownership(
                    job, owner, req.worker_id, req.assignment_generation, now
                )

            if req.timestamp is None:
                from app.domain.capture import classify_failure_reason

                category = classify_failure_reason(req.reason)
                if category == "intervention_required":
                    validate_job_transition(job.status, "awaiting_user_action")
                    job.status = "awaiting_user_action"
                    job.interventions += 1
                elif category == "transient":
                    job.startup_failure_count += 1
                    if job.startup_failure_count > self.settings.capture_max_retries:
                        validate_job_transition(job.status, "failed")
                        job.status = "failed"
                        job.startup_next_retry_at = None
                    else:
                        validate_job_transition(job.status, "queued")
                        job.status = "queued"
                        delay = retry_delay(
                            job.startup_failure_count,
                            self.settings.capture_retry_base_delay_seconds,
                            self.settings.capture_retry_max_delay_seconds,
                        )
                        job.startup_next_retry_at = now + delay
                else:
                    validate_job_transition(job.status, "failed")
                    job.status = "failed"
                job.message = req.message or req.reason
                job.updated_at = now
                self._release_worker_assignment(tx, job, now=now)
                self._refresh_job_state(tx, job)
                tx.save(None, job)
                return job

            if req.timestamp not in job.timestamps:
                raise CaptureError("Timestamp is outside the capture schedule", 422)

            existing = tx.get_retry_state(job_id, req.timestamp)
            next_state, category = compute_retry_update(
                existing,
                timestamp=req.timestamp,
                reason=req.reason,
                now=now,
                max_retries=self.settings.capture_max_retries,
                base_delay_seconds=self.settings.capture_retry_base_delay_seconds,
                max_delay_seconds=self.settings.capture_retry_max_delay_seconds,
            )
            tx.upsert_retry_state(job_id, next_state)

            if category == "intervention_required":
                validate_job_transition(job.status, "awaiting_user_action")
                job.status = "awaiting_user_action"
                job.interventions += 1
                job.message = req.message or req.reason
                self._release_worker_assignment(tx, job, now=now)
            elif category == "permanent":
                validate_job_transition(job.status, "failed")
                job.status = "failed"
                job.message = req.message or req.reason
                self._release_worker_assignment(tx, job, now=now)
            else:
                self._refresh_job_state(tx, job)
                eligible_now, earliest_retry = select_instruction_batch(
                    job.missing_timestamps,
                    tx.retry_states(job_id),
                    now=now,
                    batch_size=self.settings.capture_instruction_batch_size,
                )
                if not eligible_now and earliest_retry is None and job.missing_timestamps:
                    validate_job_transition(job.status, "failed")
                    job.status = "failed"
                    job.message = req.message or f"Retries exhausted for timestamp {req.timestamp}"
                    self._release_worker_assignment(tx, job, now=now)
                elif job.status in {"assigned", "capturing"}:
                    job.status = "retrying"
                    job.message = req.message or f"Retry scheduled for timestamp {req.timestamp}"

            job.updated_at = now
            self._refresh_job_state(tx, job)
            tx.save(None, job)
            return job

    def pause_job(self, job_id: str, *, message: str | None = None) -> CaptureJob:
        now = time.time()
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            validate_job_transition(job.status, "paused")
            self._release_worker_assignment(tx, job, now=now)
            job.status = "paused"
            job.message = message or "Paused by user"
            job.updated_at = now
            self._refresh_job_state(tx, job)
            tx.save(None, job)
            return job

    def resume_job(
        self, job_id: str, *, access_confirmed: bool = False, message: str | None = None
    ) -> CaptureJob:
        now = time.time()
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            if job.status == "awaiting_user_action" and not access_confirmed:
                raise CaptureError("Explicit access confirmation is required", 409)
            validate_job_transition(job.status, "queued")
            job.status = "queued"
            job.message = message or "Resumed to queue"
            job.startup_failure_count = 0
            job.startup_next_retry_at = None
            job.updated_at = now
            self._refresh_job_state(tx, job)
            tx.save(None, job)
            return job

    def cancel_job(self, job_id: str, *, message: str | None = None) -> CaptureJob:
        now = time.time()
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            validate_job_transition(job.status, "cancelled")
            self._release_worker_assignment(tx, job, now=now)
            job.status = "cancelled"
            job.message = message or "Cancelled by user"
            job.updated_at = now
            self._refresh_job_state(tx, job)
            tx.save(None, job)
        with self._pdf_lock:
            cancel = self._pdf_cancellations.get(job_id)
            if cancel is not None:
                cancel.set()
        return job

    def retry_frames(self, job_id: str, timestamps: list[int] | None = None) -> CaptureJob:
        now = time.time()
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            if job.status == "cancelled":
                raise CaptureError("Cancelled jobs cannot be retried", 409)
            self._refresh_job_state(tx, job)
            targets = (
                timestamps
                if timestamps is not None
                else sorted(
                    set(job.missing_timestamps) | {s.timestamp for s in tx.retry_states(job_id)}
                )
            )
            for ts in targets:
                if ts not in job.timestamps:
                    raise CaptureError("Timestamp is outside the capture schedule", 422)
                tx.delete_retry_state(job_id, ts)
            if job.status == "completed" and not job.missing_timestamps:
                raise CaptureError("No missing screenshots; regenerate the PDF instead")
            if job.status in {"failed", "completed"}:
                # Explicit integrity recovery is the sole exception for completed captures.
                if job.status != "completed":
                    validate_job_transition(job.status, "queued")
                job.status = "queued"
                job.startup_failure_count = 0
                job.startup_next_retry_at = None
                job.message = "Explicit frame retry requested"
            job.updated_at = now
            self._refresh_job_state(tx, job)
            tx.save(None, job)
            return job

    def complete(
        self,
        owner: str | None,
        job_id: str,
        *,
        worker_id: str | None = None,
        assignment_generation: int | None = None,
        auto_generate_pdf: bool = True,
    ) -> CaptureJob:
        incomplete = False
        should_enqueue = False
        now = time.time()
        with self.repository.transaction() as tx:
            job = tx.job(None if worker_id is not None else owner, job_id)
            if job.status in {"completed", "generating_pdf"}:
                result_job = self._refresh_job_state(tx, job)
                should_enqueue = job.status == "generating_pdf" and auto_generate_pdf
            else:
                if worker_id is not None and owner is not None:
                    self._assert_worker_ownership(job, owner, worker_id, assignment_generation, now)
                self._refresh_job_state(tx, job)
                if job.missing_timestamps or job.status not in {
                    "assigned",
                    "capturing",
                    "retrying",
                }:
                    tx.save(None, job)
                    incomplete = True
                    result_job = job
                else:
                    self._release_worker_assignment(tx, job, now=now)
                    if not auto_generate_pdf:
                        job.status = "completed"
                        job.updated_at = now
                        tx.save(None, job)
                        return job
                    validate_job_transition(job.status, "generating_pdf")
                    job.status = "generating_pdf"
                    job.message = None
                    job.updated_at = now
                    tx.save(None, job)
                    result_job = job
                    should_enqueue = True
        if incomplete:
            raise CaptureError("Every scheduled timestamp must be uploaded before completion", 409)
        if should_enqueue:
            self._enqueue_pdf_generation(job_id)
        return result_job

    def generate_pdf(self, owner: str | None, job_id: str, *, wait: bool = False) -> CaptureJob:
        if self.stream_processing and self.stream_processing.owns(job_id):
            return self.stream_processing.regenerate(job_id)
        with self.repository.transaction() as tx:
            job = tx.job(owner, job_id)
            if job.status not in {"completed", "generating_pdf", "failed"}:
                raise CaptureError("Complete the capture job before generating a PDF")
            frames = sorted(tx.frames(job_id), key=lambda f: f.timestamp)
            if job.screenshots_archived:
                restore_frames(self._pdf_file_path(job.id), job, frames, self._job_dir(job.id))
            completeness = inspect_job_frames(job, frames, self._job_dir(job.id))
            if completeness.missing_timestamps:
                raise CaptureError(
                    "Stored screenshot integrity check failed; recapture missing frames"
                )
            if job.status != "generating_pdf":
                validate_job_transition(job.status, "generating_pdf")
                job.status = "generating_pdf"
                job.message = None
                job.updated_at = time.time()
                tx.save(None, job)
            result_job = self._refresh_job_state(tx, job)
        future = self._enqueue_pdf_generation(job_id)
        if wait and future is not None:
            future.result()
            return self.get(owner, job_id)
        return result_job

    def _enqueue_pdf_generation(self, job_id: str) -> Future[None] | None:
        with self._pdf_lock:
            if self._shutting_down:
                return None
            existing = self._pdf_futures.get(job_id)
            if existing is not None and not existing.done():
                return existing
            self._pdf_cancellations[job_id] = threading.Event()
            future = self._pdf_executor.submit(self._run_pdf_generation, job_id)
            self._pdf_futures[job_id] = future
        future.add_done_callback(lambda completed: self._forget_pdf_future(job_id, completed))
        return future

    def _forget_pdf_future(self, job_id: str, completed: Future[None]) -> None:
        with self._pdf_lock:
            if self._pdf_futures.get(job_id) is completed:
                self._pdf_futures.pop(job_id, None)
        # A regenerate request can arrive after publication but before this future finishes.
        if completed.exception() is None and not self._shutting_down:
            with self.repository.transaction() as tx:
                regenerate = tx.job(None, job_id).status == "generating_pdf"
            if regenerate:
                self._enqueue_pdf_generation(job_id)

    def _run_pdf_generation(self, job_id: str) -> None:
        pending_pdf = self._job_dir(job_id) / f"{uuid4()}.pending.pdf"
        try:
            with self.repository.transaction() as tx:
                job = tx.job(None, job_id)
                if job.status != "generating_pdf":
                    return
                frames = sorted(tx.frames(job_id), key=lambda f: f.timestamp)
                completeness = inspect_job_frames(job, frames, self._job_dir(job.id))
                if completeness.missing_timestamps:
                    job.status = "failed"
                    job.message = (
                        "Stored screenshot integrity check failed; recapture missing frames"
                    )
                    job.updated_at = time.time()
                    tx.save(None, job)
                    return

            pdf_dest = pending_pdf
            try:
                result = self.generator.generate(
                    [
                        PdfImageInput(
                            image_path=self._frame_path(job.id, frame.timestamp),
                            timestamp_seconds=frame.timestamp,
                        )
                        for frame in frames
                    ],
                    PdfDocumentMetadata(
                        title=job.request.title,
                        youtube_video_id=job.request.video_id,
                        source_url=f"https://www.youtube.com/watch?v={job.request.video_id}",
                    ),
                    pdf_dest,
                    cancel=self._pdf_cancellations.get(job_id),
                    config=PdfConfig(
                        compression="lossless",
                        min_free_disk_mb=self.settings.capture_min_free_disk_mb,
                    ),
                )
            except (PdfError, OSError, RuntimeError) as exc:
                with self.repository.transaction() as tx:
                    failed_job = tx.job(None, job_id)
                    if failed_job.status == "cancelled":
                        return
                    failed_job.status = "failed"
                    failed_job.message = f"PDF generation failed: {exc}"
                    failed_job.updated_at = time.time()
                    tx.save(None, failed_job)
                logger.warning("Capture PDF generation failed", extra={"job_id": job_id})
                return

            with self.repository.transaction() as tx:
                completed_job = tx.job(None, job_id)
                if completed_job.status != "generating_pdf":
                    return
                try:
                    verify_archive(
                        pending_pdf,
                        completed_job.model_copy(update={"pdf_size": result.file_size_bytes}),
                        frames,
                    )
                    durable_replace(pending_pdf, self._pdf_file_path(job_id))
                except (OSError, CaptureError):
                    completed_job.status = "failed"
                    completed_job.message = (
                        "PDF publication failed; check storage permissions and free space, "
                        "then retry PDF generation"
                    )
                    completed_job.updated_at = time.time()
                    tx.save(None, completed_job)
                    logger.error("Capture PDF publication failed", extra={"job_id": job_id})
                    return
                completed_job.screenshots_archived = False
                completed_job.pdf_size = result.file_size_bytes
                completed_job.status = "completed"
                completed_job.message = None
                completed_job.updated_at = time.time()
                self._refresh_job_state(tx, completed_job)
                tx.save(None, completed_job)
                logger.info("Capture PDF generated", extra={"job_id": job_id})
        finally:
            pending_pdf.unlink(missing_ok=True)
            with self._pdf_lock:
                self._pdf_cancellations.pop(job_id, None)

    def screenshot_page(self, job_id: str, page: int, page_size: int) -> ScreenshotPage:
        if self.stream_processing and self.stream_processing.owns(job_id):
            stream_job = self.stream_processing.controller.get(job_id)
            timestamps = stream_job.timestamps[(page - 1) * page_size : page * page_size]
            with self.repository.transaction() as tx:
                frames = {f.timestamp: f for f in tx.frames(job_id, timestamps)}
            return ScreenshotPage(
                items=[ScreenshotItem(timestamp=t, frame=frames.get(t)) for t in timestamps],
                total=len(stream_job.timestamps),
                page=page,
                page_size=page_size,
            )
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            timestamps = job.timestamps[(page - 1) * page_size : page * page_size]
            frames = {frame.timestamp: frame for frame in tx.frames(job.id, timestamps)}
            return ScreenshotPage(
                items=[
                    ScreenshotItem(timestamp=timestamp, frame=frames.get(timestamp))
                    for timestamp in timestamps
                ],
                total=len(job.timestamps),
                page=page,
                page_size=page_size,
            )

    def screenshot_bytes(self, job_id: str, timestamp: int) -> bytes:
        if self.stream_processing and self.stream_processing.owns(job_id):
            stream_job = self.stream_processing.controller.get(job_id)
            if timestamp not in stream_job.captured:
                raise CaptureError("Screenshot not found", 404)
            path = self._frame_path(job_id, timestamp)
            with self.repository.transaction() as tx:
                frames = tx.frames(job_id, [timestamp])
            if not frames or not verify_jpeg_file(path, frames[0].sha256):
                raise CaptureError("Screenshot integrity check failed", 409)
            return path.read_bytes()
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            if timestamp not in job.captured:
                raise CaptureError("Screenshot is missing; retry this timestamp", 404)
            if job.screenshots_archived:
                restore_timestamp(
                    self._pdf_file_path(job.id),
                    job,
                    tx.frames(job.id),
                    self._job_dir(job.id),
                    timestamp,
                )
            path = self._frame_path(job_id, timestamp)
            if not path.is_file() or path.is_symlink():
                raise CaptureError("Screenshot is missing; retry this timestamp", 404)
            return path.read_bytes()

    def delete_pdf(self, job_id: str) -> None:
        if self.stream_processing and self.stream_processing.owns(job_id):
            self.stream_processing.delete_pdf(job_id)
            return
        with self.repository.transaction() as tx:
            job = tx.job(None, job_id)
            if job.status == "generating_pdf":
                raise CaptureError("Wait for PDF generation before deleting it")
            path = self._pdf_file_path(job.id)
            if job.screenshots_archived:
                restore_frames(path, job, tx.frames(job.id), self._job_dir(job.id))
                job.screenshots_archived = False
            path.unlink(missing_ok=True)
            job.pdf_size = 0
            job.updated_at = time.time()
            tx.save(None, job)

    def pdf_path(self, owner: str | None, job_id: str) -> Path:
        if self.stream_processing and self.stream_processing.owns(job_id):
            stream_job = self.stream_processing.controller.get(job_id)
            path = self._pdf_file_path(job_id)
            if not stream_job.pdf_size or path.is_symlink() or not path.is_file():
                raise CaptureError("Generate the PDF first", 404)
            return path
        job = self.get(owner, job_id)
        path = self._pdf_file_path(job.id)
        if not job.pdf_size or path.is_symlink() or not path.is_file():
            raise CaptureError("Generate the capture PDF first", 404)
        return path

    def metrics(self, owner: str | None, job_id: str) -> dict[str, object]:
        with self.repository.transaction() as tx:
            job = self._refresh_job_state(tx, tx.job(owner, job_id))
            frames = tx.frames(job_id)
            count = len(frames)
            return {
                "job": job.model_dump(mode="json"),
                "frames": [f.model_dump() for f in frames],
                "uploaded_bytes": sum(f.size for f in frames),
                "average_seek_ms": sum(f.seek_ms for f in frames) / count if count else None,
                "average_capture_ms": sum(f.capture_ms for f in frames) / count if count else None,
                "elapsed_seconds": job.updated_at - job.created_at,
                "cpu_memory": "Measure Chrome Task Manager and host processes during a live run",
                "network_scope": "JPEG payload bytes only; Chrome playback traffic is not measured",
            }
