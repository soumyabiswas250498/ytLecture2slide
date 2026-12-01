"""Explicit retention of completed captures, backed by exact JPEG streams in PDFs."""

import hashlib
import time
from pathlib import Path
from typing import TYPE_CHECKING

import pymupdf
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.domain.capture import CaptureError, CaptureFrame, CaptureJob
from app.infrastructure.capture_images import durable_replace, publish_bytes, verify_jpeg_file
from app.infrastructure.capture_models import CaptureJobRecord
from app.infrastructure.models import AppSettingRecord

if TYPE_CHECKING:
    from app.services.capture import CaptureService


class RetentionPolicy(BaseModel):
    retention_days: int = Field(default=30, ge=0, le=3650)
    # No scheduler or automatic deletion is installed. Approval is a later decision.
    automatic_deletion: bool = False


class StorageSummary(BaseModel):
    temporary_video_bytes: int = 0
    retained_source_bytes: int = 0
    screenshot_bytes: int = 0
    pdf_bytes: int = 0
    reclaimable_bytes: int = 0
    eligible_jobs: int = 0
    protected_jobs: int = 0
    cleaned_files: int = 0
    cleaned_bytes: int = 0
    dry_run: bool = True
    policy: RetentionPolicy
    errors: list[str] = Field(default_factory=list)


def pdf_jpeg(document: pymupdf.Document, page_index: int, frame: CaptureFrame) -> bytes:
    images = document[page_index].get_images(full=True)
    if len(images) != 1:
        raise CaptureError("PDF does not contain exactly one image per screenshot", 409)
    extracted = document.extract_image(images[0][0])
    data = bytes(extracted.get("image", b""))
    if (
        extracted.get("ext") != "jpeg"
        or (extracted.get("width"), extracted.get("height")) != (frame.width, frame.height)
        or len(data) != frame.size
        or hashlib.sha256(data).hexdigest() != frame.sha256
    ):
        raise CaptureError("PDF JPEG differs from committed screenshot; originals preserved", 409)
    return data


def verify_archive(path: Path, job: CaptureJob, frames: list[CaptureFrame]) -> None:
    """Check all expected pages and exact JPEG bytes, one image at a time."""
    if (
        not job.pdf_size
        or path.is_symlink()
        or not path.is_file()
        or path.stat().st_size != job.pdf_size
        or [f.timestamp for f in frames] != sorted(job.timestamps)
    ):
        raise CaptureError("Complete committed PDF and all screenshot records are required", 409)
    try:
        with pymupdf.open(path) as document:
            if len(document) != len(frames):
                raise CaptureError("PDF page count differs from screenshot schedule", 409)
            for index, frame in enumerate(frames):
                pdf_jpeg(document, index, frame)
    except (RuntimeError, ValueError) as exc:
        raise CaptureError("PDF cannot be verified; screenshots preserved", 409) from exc


def restore_frames(path: Path, job: CaptureJob, frames: list[CaptureFrame], root: Path) -> None:
    verify_archive(path, job, frames)
    with pymupdf.open(path) as document:
        for index, frame in enumerate(frames):
            destination = root / f"{frame.timestamp}.jpg"
            if not verify_jpeg_file(destination, frame.sha256):
                if destination.is_symlink():
                    raise CaptureError("Unsafe screenshot path; recovery refused", 409)
                publish_bytes(destination, pdf_jpeg(document, index, frame))


def restore_timestamp(
    path: Path, job: CaptureJob, frames: list[CaptureFrame], root: Path, timestamp: int
) -> None:
    if path.is_symlink() or not path.is_file() or path.stat().st_size != job.pdf_size:
        raise CaptureError("Verified PDF is missing; restore it from backup", 409)
    try:
        with pymupdf.open(path) as document:
            if len(document) != len(job.timestamps) or len(frames) != len(job.timestamps):
                raise CaptureError("PDF archive is incomplete", 409)
            for index, frame in enumerate(frames):
                if frame.timestamp == timestamp:
                    destination = root / f"{timestamp}.jpg"
                    if destination.is_symlink():
                        raise CaptureError("Unsafe screenshot destination", 409)
                    if not verify_jpeg_file(destination, frame.sha256):
                        publish_bytes(destination, pdf_jpeg(document, index, frame))
                    return
    except (RuntimeError, ValueError) as exc:
        raise CaptureError("Archived screenshot cannot be recovered", 409) from exc
    raise CaptureError("Screenshot metadata is missing", 404)


class CaptureStorageService:
    def __init__(self, capture: "CaptureService") -> None:
        self.capture = capture

    def policy(self) -> RetentionPolicy:
        with self.capture.repository.sessions() as session:
            row = session.get(AppSettingRecord, "capture_retention")
            return RetentionPolicy.model_validate_json(row.value_json) if row else RetentionPolicy()

    def save_policy(self, policy: RetentionPolicy) -> RetentionPolicy:
        if policy.automatic_deletion:
            raise CaptureError("Automatic deletion is disabled pending retention approval", 422)
        with self.capture.repository.transaction() as tx:
            row = tx.session.get(AppSettingRecord, "capture_retention")
            if row is None:
                tx.session.add(
                    AppSettingRecord(key="capture_retention", value_json=policy.model_dump_json())
                )
            else:
                row.value_json = policy.model_dump_json()
        return policy

    def inspect(self, *, dry_run: bool = True) -> StorageSummary:
        policy = self.policy()
        summary = StorageSummary(policy=policy, dry_run=dry_run)
        cutoff = time.time() - policy.retention_days * 86400
        # Page by stable primary key so memory and read transactions remain bounded.
        after = ""
        while True:
            with self.capture.repository.sessions() as session:
                records = list(
                    session.scalars(
                        select(CaptureJobRecord.payload)
                        .where(
                            CaptureJobRecord.id > after,
                            CaptureJobRecord.processing_mode == "canvas",
                        )
                        .order_by(CaptureJobRecord.id)
                        .limit(100)
                    )
                )
            if not records:
                break
            for payload in records:
                job = CaptureJob.model_validate_json(payload)
                after = job.id
                try:
                    self._inspect_job(job, cutoff, summary)
                except (CaptureError, OSError, RuntimeError, ValueError):
                    summary.protected_jobs += 1
                    summary.errors.append(
                        f"Job {job.id}: verification failed; remaining files preserved"
                    )
        # Stream retention is conservative: measure files, leave deletion to explicit review.
        from app.domain.stream import StreamJob

        with self.capture.repository.sessions() as session:
            for payload in session.scalars(
                select(CaptureJobRecord.payload)
                .where(CaptureJobRecord.processing_mode == "stream")
                .execution_options(yield_per=20)
            ):
                stream_job = StreamJob.model_validate_json(payload)
                root = self.capture._job_dir(stream_job.id)
                summary.screenshot_bytes += sum(
                    p.stat().st_size
                    for p in root.glob("*.jpg")
                    if p.is_file() and not p.is_symlink()
                )
                pdf = self.capture._pdf_file_path(stream_job.id)
                if pdf.is_file() and not pdf.is_symlink():
                    summary.pdf_bytes += pdf.stat().st_size
                source = (
                    self.capture.settings.storage_dir / "stream-videos" / f"{stream_job.id}.video"
                )
                if (
                    stream_job.status in {"failed", "cancelled"}
                    and source.is_file()
                    and not source.is_symlink()
                ):
                    summary.retained_source_bytes += source.stat().st_size
        video_root = self.capture.settings.storage_dir / "stream-videos"
        summary.temporary_video_bytes = sum(
            p.stat().st_size
            for p in video_root.rglob("*")
            if p.is_file() and not p.is_symlink() and p.suffix != ".json"
        )
        return summary

    def _inspect_job(self, job: CaptureJob, cutoff: float, summary: StorageSummary) -> None:
        root = self.capture._job_dir(job.id)
        pdf = self.capture._pdf_file_path(job.id)
        if pdf.is_file() and not pdf.is_symlink():
            summary.pdf_bytes += pdf.stat().st_size
        with self.capture.repository.sessions() as session:
            from app.repositories.capture import CaptureTransaction

            frames = CaptureTransaction(session).frames(job.id)
        sources = [root / f"{f.timestamp}.jpg" for f in frames]
        present = [p for p in sources if p.is_file() and not p.is_symlink()]
        size = sum(p.stat().st_size for p in present)
        summary.screenshot_bytes += size
        if job.status != "completed" or job.updated_at > cutoff or not size:
            summary.protected_jobs += 1
            return
        verify_archive(pdf, job, frames)
        for frame, source in zip(frames, sources, strict=True):
            if (
                source.is_symlink()
                or (source.exists() and not verify_jpeg_file(source, frame.sha256))
                or (not source.exists() and not job.screenshots_archived)
            ):
                raise CaptureError("Screenshot integrity check failed", 409)
        summary.reclaimable_bytes += size
        summary.eligible_jobs += 1
        if summary.dry_run:
            return
        # Recheck ownership/state under the same cross-process lock as job mutations.
        # A committed archive marker precedes deletion so interruption is recoverable.
        with self.capture.repository.transaction() as tx:
            current = tx.job(None, job.id)
            if current.status != "completed" or current.updated_at != job.updated_at:
                raise CaptureError("Job changed during storage inspection", 409)
            verify_archive(pdf, current, frames)
            durable_replace(pdf, pdf)
            current.screenshots_archived = True
            tx.save(None, current)
        with self.capture.repository.transaction() as tx:
            current = tx.job(None, job.id)
            if current.status != "completed" or current.updated_at != job.updated_at:
                raise CaptureError("Job changed before cleanup", 409)
            # File verification above is cached by inode/size/mtime/ctime, never by name alone.
            for frame, source in zip(frames, sources, strict=True):
                if source.is_file() and verify_jpeg_file(source, frame.sha256):
                    removed = source.stat().st_size
                    source.unlink()
                    summary.cleaned_files += 1
                    summary.cleaned_bytes += removed
