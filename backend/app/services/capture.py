"""Local Chrome capture orchestration and independent screenshot PDF generation."""

import hashlib
import logging
import secrets
import time
from pathlib import Path
from uuid import uuid4

from app.core.config import Settings
from app.domain.capture import CaptureError, CaptureFrame, CaptureJob, CaptureRequest, CaptureUpdate
from app.domain.pdfs import PdfConfig, PdfDocumentMetadata, PdfImageInput
from app.infrastructure.capture_images import jpeg_dimensions, publish_bytes
from app.infrastructure.pdf_generator import PyMuPdfGenerator
from app.repositories.capture import CaptureRepository

logger = logging.getLogger("app.capture")


class CaptureService:
    def __init__(
        self, repository: CaptureRepository, settings: Settings, generator: PyMuPdfGenerator
    ) -> None:
        self.repository = repository
        self.settings = settings
        self.root = settings.storage_dir / "chrome-capture-poc"
        self.generator = generator

    @staticmethod
    def token_hash(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    def register(self, installation_id: str) -> str:
        token = secrets.token_urlsafe(32)
        with self.repository.transaction() as tx:
            tx.register(installation_id, self.token_hash(token))
        return token

    def authenticate(self, token: str) -> str:
        with self.repository.transaction() as tx:
            return tx.owner(self.token_hash(token))

    def create(self, owner: str, request: CaptureRequest) -> CaptureJob:
        with self.repository.transaction() as tx:
            jobs = tx.jobs(owner)
            for job in jobs:
                if job.request.request_id == request.request_id:
                    if job.request != request:
                        raise CaptureError("Request ID already used for a different job")
                    return job
            if any(
                j.status in {"ready", "capturing", "paused", "awaiting_user_action"} for j in jobs
            ):
                raise CaptureError("Finish or cancel the existing capture job first")
            now = time.time()
            job = CaptureJob(
                id=str(uuid4()),
                request=request,
                timestamps=request.schedule(),
                created_at=now,
                updated_at=now,
            )
            tx.save(owner, job)
            logger.info("Capture job created", extra={"job_id": job.id})
            return job

    def jobs(self, owner: str) -> list[CaptureJob]:
        with self.repository.transaction() as tx:
            return tx.jobs(owner)

    def get(self, owner: str, job_id: str) -> CaptureJob:
        with self.repository.transaction() as tx:
            return tx.job(owner, job_id)

    def update(self, owner: str, job_id: str, update: CaptureUpdate) -> CaptureJob:
        with self.repository.transaction() as tx:
            job = tx.job(owner, job_id)
            if update.status == "capturing" and not update.access_confirmed:
                raise CaptureError("Explicit access confirmation is required")
            if update.status == "capturing" and any(
                other.id != job.id
                and other.status in {"ready", "capturing", "paused", "awaiting_user_action"}
                for other in tx.jobs(owner)
            ):
                raise CaptureError("Another capture job is active")
            if (
                update.status == "capturing"
                and sum(other.id != job.id and other.status == "capturing" for other in tx.jobs())
                >= self.settings.capture_concurrent_limit
            ):
                raise CaptureError("Configured capture concurrency limit reached")
            if update.status == job.status:
                return job
            allowed: dict[str, set[str]] = {
                "ready": {"capturing", "cancelled", "awaiting_user_action", "failed"},
                "capturing": {"paused", "awaiting_user_action", "cancelled", "failed"},
                "paused": {"capturing", "cancelled", "awaiting_user_action"},
                "awaiting_user_action": {"capturing", "cancelled", "paused"},
                "failed": {"capturing", "cancelled"},
            }
            if update.status not in allowed.get(job.status, set()):
                raise CaptureError("Invalid capture state transition")
            if update.status == "awaiting_user_action":
                job.interventions += 1
            job.status = update.status
            job.message = update.message
            job.updated_at = time.time()
            tx.save(owner, job)
            logger.info("Capture status changed", extra={"job_id": job.id, "status": job.status})
            return job

    def upload(self, owner: str, job_id: str, frame: CaptureFrame, data: bytes) -> CaptureFrame:
        if len(data) > self.settings.capture_max_upload_bytes:
            raise CaptureError("Screenshot exceeds configured upload limit", 413)
        if jpeg_dimensions(data, self.settings.capture_max_pixels) != (frame.width, frame.height):
            raise CaptureError("Screenshot dimensions do not match metadata", 422)
        if abs(frame.actual_time - frame.timestamp) > 0.3:
            raise CaptureError("Screenshot timestamp does not match requested seek", 422)
        frame.sha256 = hashlib.sha256(data).hexdigest()
        frame.size = len(data)
        with self.repository.transaction() as tx:
            job = tx.job(owner, job_id)
            if frame.timestamp not in job.timestamps:
                raise CaptureError("Timestamp is outside the capture schedule", 422)
            path = self.root / job.id / f"{frame.timestamp}.jpg"
            for existing in tx.frames(job_id):
                if existing.timestamp == frame.timestamp:
                    if existing.sha256 != frame.sha256:
                        raise CaptureError("Conflicting screenshot for an existing timestamp")
                    if (
                        not path.is_file()
                        or hashlib.sha256(path.read_bytes()).hexdigest() != frame.sha256
                    ):
                        publish_bytes(path, data)
                    return existing
            if job.status != "capturing":
                raise CaptureError("Job must be capturing before accepting a new screenshot")
            publish_bytes(path, data)
            tx.add_frame(job_id, frame)
            job.captured.append(frame.timestamp)
            job.updated_at = time.time()
            tx.save(owner, job)
            logger.info("Screenshot stored", extra={"job_id": job_id, "timestamp": frame.timestamp})
        return frame

    def complete(self, owner: str, job_id: str) -> CaptureJob:
        with self.repository.transaction() as tx:
            job = tx.job(owner, job_id)
            if job.status == "completed":
                return job
            if job.status != "capturing" or set(job.captured) != set(job.timestamps):
                raise CaptureError("Every scheduled timestamp must be uploaded before completion")
            job.status = "completed"
            job.updated_at = time.time()
            tx.save(owner, job)
            return job

    def generate_pdf(self, owner: str, job_id: str) -> CaptureJob:
        with self.repository.transaction() as tx:
            job = tx.job(owner, job_id)
            if job.status != "completed":
                raise CaptureError("Complete the capture job before generating a PDF")
            frames = sorted(tx.frames(job_id), key=lambda f: f.timestamp)
            for frame in frames:
                image = self.root / job.id / f"{frame.timestamp}.jpg"
                if (
                    not image.is_file()
                    or hashlib.sha256(image.read_bytes()).hexdigest() != frame.sha256
                ):
                    raise CaptureError(
                        "Stored screenshot integrity check failed; restore from extension"
                    )
            result = self.generator.generate(
                [
                    PdfImageInput(
                        image_path=self.root / job.id / f"{frame.timestamp}.jpg",
                        timestamp_seconds=frame.timestamp,
                    )
                    for frame in frames
                ],
                PdfDocumentMetadata(
                    title=job.request.title,
                    youtube_video_id=job.request.video_id,
                    source_url=f"https://www.youtube.com/watch?v={job.request.video_id}",
                ),
                self.root / job.id / "capture.pdf",
                config=PdfConfig(
                    compression="lossless", min_free_disk_mb=self.settings.pdf_min_free_disk_mb
                ),
            )
            job.pdf_size = result.file_size_bytes
            tx.save(owner, job)
            return job

    def pdf_path(self, owner: str, job_id: str) -> Path:
        job = self.get(owner, job_id)
        path = self.root / job.id / "capture.pdf"
        if not job.pdf_size or not path.is_file():
            raise CaptureError("Generate the capture PDF first", 404)
        return path

    def metrics(self, owner: str, job_id: str) -> dict[str, object]:
        with self.repository.transaction() as tx:
            job = tx.job(owner, job_id)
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
