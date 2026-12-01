"""Recoverable, separately limited backend video-to-PDF execution."""

import hashlib
import logging
import os
import threading
import time
from collections.abc import Callable
from pathlib import Path

from app.domain.capture import (
    CaptureError,
    CaptureFrame,
    CaptureJob,
    CaptureRequest,
    generate_schedule,
)
from app.domain.pdfs import PdfConfig, PdfDocumentMetadata, PdfError, PdfImageInput
from app.domain.stream import StreamJob, StreamStatus
from app.domain.time_format import format_timestamp
from app.infrastructure.capture_images import durable_replace, jpeg_dimensions, verify_jpeg_file
from app.infrastructure.native_video import NativeVideo, VideoFormat, VideoProbe, VideoStream
from app.infrastructure.pdf_generator import PyMuPdfGenerator
from app.services.capture import CaptureService
from app.services.capture_storage import verify_archive
from app.services.stream_upload import StreamUploadService

logger = logging.getLogger(__name__)
ACTIVE = {"uploaded", "validating", "extracting", "generating_pdf"}


class ProcessingInterrupted(Exception):
    """Control state changed or application is stopping."""


class StreamProcessingService:
    def __init__(self, transfer: StreamUploadService, capture: CaptureService) -> None:
        self.transfer = transfer
        self.controller = transfer.controller
        self.repository = self.controller.repository
        self.settings = self.controller.settings
        self.capture = capture
        self.native = NativeVideo(
            self.settings.stream_ffmpeg_path, self.settings.stream_ffprobe_path
        )
        self.stop = threading.Event()
        self.threads: list[threading.Thread] = []

    def owns(self, job_id: str) -> bool:
        from app.infrastructure.capture_models import CaptureJobRecord

        with self.repository.sessions() as session:
            row = session.get(CaptureJobRecord, job_id)
            return row is not None and row.processing_mode == "stream"

    def regenerate(self, job_id: str) -> CaptureJob:
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            if job.status not in {"completed", "failed"}:
                raise CaptureError("Wait for processing to finish before regenerating PDF")
            if not job.timestamps or job.captured != job.timestamps:
                raise CaptureError("Complete screenshot extraction before regenerating PDF")
            job.status = "generating_pdf"
            job.desired_state = "running"
            job.processing.stage_started_at = time.time()
            job.processing.pdf_percent = 0
            job.processing.pdf_elapsed = None
            tx.save_stream(job)
            return self.archive_job(job)

    def delete_pdf(self, job_id: str) -> None:
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            if job.status in ACTIVE:
                raise CaptureError("Wait for processing to finish before deleting PDF")
            self.capture._pdf_file_path(job_id).unlink(missing_ok=True)
            job.pdf_size = 0
            tx.save_stream(job)

    def start(self) -> None:
        for slot in range(self.capture.processing_max):
            thread = threading.Thread(target=self._loop, args=(slot,), daemon=True)
            self.threads.append(thread)
            thread.start()

    def shutdown(self) -> None:
        self.stop.set()
        for thread in self.threads:
            thread.join()

    def _loop(self, slot: int) -> None:
        while not self.stop.is_set():
            if slot >= self.settings.stream_processing_limit:
                self.stop.wait(0.5)
                continue
            try:
                # Persistent inode locks enforce capacity and job exclusivity across processes.
                with self.transfer.lock(f"processing-slot-{slot}"):
                    with self.repository.stream_transaction() as tx:
                        ids = [
                            j.id
                            for j in tx.stream_jobs(processing_only=True)
                            if (
                                j.receipt_id
                                and (
                                    j.status in ACTIVE | {"retrying"}
                                    or j.status == "completed"
                                    and not j.video_cleaned
                                )
                            )
                        ]
                    for job_id in ids:
                        if self.stop.is_set() or slot >= self.settings.stream_processing_limit:
                            break
                        self.process(job_id)
            except CaptureError as exc:
                if str(exc) != "Video transfer already active":
                    logger.exception("Backend processing scheduler error")
            except (OSError, ValueError):
                logger.exception("Backend processing scheduler error")
            self.stop.wait(0.5)

    def _check(self, job_id: str) -> None:
        if self.stop.is_set():
            raise ProcessingInterrupted()
        job = self.controller.get(job_id)
        if time.time() - job.updated_at >= self.settings.stream_progress_persist_seconds:
            self._update(job_id, lambda j: None)
        if job.desired_state != "running" or job.status not in ACTIVE:
            raise ProcessingInterrupted()
        if time.time() - (job.processing.stage_started_at or time.time()) > (
            self.settings.stream_processing_timeout_seconds
        ):
            raise CaptureError("Backend processing stage timed out; source video preserved")

    def _update(self, job_id: str, change: Callable[[StreamJob], None]) -> StreamJob:
        with self.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            if job.desired_state != "running" or job.status not in ACTIVE:
                raise ProcessingInterrupted()
            change(job)
            now = time.time()
            p = job.processing
            p.stage_elapsed = format_timestamp(now - (p.stage_started_at or now))
            p.overall_elapsed = format_timestamp(now - (p.started_at or now))
            job.updated_at = now
            tx.save_stream(job)
            return job

    def _stage(self, job_id: str, status: StreamStatus) -> StreamJob:
        def change(job: StreamJob) -> None:
            job.status = status
            job.processing.started_at = job.processing.started_at or time.time()
            job.processing.stage_started_at = time.time()

        return self._update(job_id, change)

    @staticmethod
    def archive_job(job: StreamJob) -> CaptureJob:
        return CaptureJob(
            id=job.id,
            status="generating_pdf" if job.status == "generating_pdf" else "completed",
            request=CaptureRequest(
                request_id=job.request.request_id,
                video_id=job.request.youtube_video_id,
                title=job.request.title,
                duration=job.processing.duration or 1,
                authorized=True,
            ),
            timestamps=job.timestamps,
            captured=job.captured,
            pdf_size=job.pdf_size,
            created_at=job.created_at,
            updated_at=job.updated_at,
        )

    def process(self, job_id: str) -> None:
        try:
            with self.transfer.lock(f"processing-{job_id}") as lock_fd:
                self.native.execution.lock_fds = (lock_fd,)
                try:
                    self._process(job_id)
                finally:
                    self.native.execution.lock_fds = ()
        except CaptureError as exc:
            if str(exc) != "Video transfer already active":
                raise

    def _process(self, job_id: str) -> None:
        job = self.controller.get(job_id)
        if job.status == "completed":
            if not job.video_cleaned:
                self._cleanup(job)
            return
        if job.status == "retrying" and job.receipt_id:
            if job.next_retry_at and job.next_retry_at > time.time():
                return
            with self.repository.stream_transaction() as tx:
                current = tx.stream_job(job_id)
                if current.status != "retrying" or current.desired_state != "running":
                    return
                current.status = "generating_pdf" if current.video_cleaned else "uploaded"
                current.failure_reason = None
                tx.save_stream(current)
        elif job.status not in ACTIVE or job.desired_state != "running":
            return
        root = self.capture._job_dir(job_id)
        root.mkdir(parents=True, exist_ok=True)
        pending = root / "stream.pending.pdf"
        try:
            # A new execution attempt gets its own timeout; downtime is not processing time.
            self._stage(job_id, self.controller.get(job_id).status)
            self._check(job_id)
            job = self.controller.get(job_id)
            with self.repository.stream_transaction() as tx:
                frames = tx.frames(job_id)
            complete = (
                [f.timestamp for f in frames] == job.timestamps
                and bool(frames)
                and all(verify_jpeg_file(root / f"{f.timestamp}.jpg", f.sha256) for f in frames)
            )
            if not complete:
                self._validate_extract(job_id, root)
            elif job.status != "generating_pdf":
                self._stage(job_id, "generating_pdf")
            self._pdf(job_id, root, pending)
            self._cleanup(self.controller.get(job_id))
        except ProcessingInterrupted:
            logger.info("Backend processing interrupted", extra={"job_id": job_id})
        except (CaptureError, PdfError, OSError, ValueError, RuntimeError) as exc:
            with self.repository.stream_transaction() as tx:
                failed = tx.stream_job(job_id)
                if failed.status in ACTIVE and failed.desired_state == "running":
                    if failed.status == "validating":
                        failed.processing.validation = "failed"
                    failed.status = "failed"
                    failed.failure_reason = str(exc)[:1000]
                    failed.retry_count += 1
                    failed.updated_at = time.time()
                    tx.save_stream(failed)
            logger.exception("Backend video processing failed", extra={"job_id": job_id})
        finally:
            pending.unlink(missing_ok=True)
            (root / "extract.pending.jpg").unlink(missing_ok=True)
            (root / "extract.pending.png").unlink(missing_ok=True)

    def _validate_extract(self, job_id: str, root: Path) -> None:
        self._stage(job_id, "validating")
        # The immutable receipt is rehashed on every resume. Reuse full-decode results only
        # when that exact source passed validation and its metadata was committed together.
        self.transfer.receipt(job_id)
        media = self.transfer.root / f"{job_id}.video"
        validated_progress = self.controller.get(job_id).processing
        if (
            validated_progress.validation == "valid"
            and validated_progress.duration
            and validated_progress.width
            and validated_progress.height
            and validated_progress.format_name
        ):
            probe = VideoProbe(
                streams=[
                    VideoStream(
                        codec_type="video",
                        width=validated_progress.width,
                        height=validated_progress.height,
                    )
                ],
                format=VideoFormat(
                    format_name=validated_progress.format_name, duration=validated_progress.duration
                ),
            )
        else:
            self._update(job_id, lambda j: setattr(j.processing, "validation", "validating"))
            probe = self.native.validate(media, lambda: self._check(job_id))
        stream = next(s for s in probe.streams if s.codec_type == "video")
        job = self.controller.get(job_id)
        source = (
            self.capture.videos.find_by_youtube_id(job.request.youtube_video_id)
            if (self.capture.videos is not None)
            else None
        )
        if (
            source
            and source.duration_seconds
            and abs(source.duration_seconds - probe.format.duration)
            > max(2, source.duration_seconds * 0.01)
        ):
            raise CaptureError("Media duration differs from available source metadata")
        if job.progress and (
            job.progress.width is not None
            and job.progress.width != stream.width
            or job.progress.height is not None
            and job.progress.height != stream.height
        ):
            raise CaptureError("Media resolution differs from downloaded source metadata")

        def validated(j: StreamJob) -> None:
            j.video_db_id = source.id if source else j.video_db_id
            j.processing.format_name = probe.format.format_name
            j.processing.validation_elapsed = format_timestamp(
                time.time() - (j.processing.stage_started_at or time.time())
            )
            j.processing.validation = "valid"
            j.processing.duration = probe.format.duration
            j.processing.width, j.processing.height = stream.width, stream.height
            if not j.timestamps:
                j.timestamps = generate_schedule(
                    probe.format.duration,
                    j.request.interval_seconds or self.capture.settings.capture_interval_seconds,
                )
            j.processing.total_frames = len(j.timestamps)

        job = self._update(job_id, validated)
        if source:
            from app.infrastructure.capture_models import CaptureJobRecord

            with self.repository.stream_transaction() as tx:
                row = tx.session.get(CaptureJobRecord, job_id)
                assert row is not None
                row.video_id = source.id
        self._stage(job_id, "extracting")
        with self.repository.stream_transaction() as tx:
            frames = {f.timestamp: f for f in tx.frames(job_id)}
        captured: list[int] = []
        for timestamp in job.timestamps:
            self._check(job_id)
            destination = root / f"{timestamp}.jpg"
            frame = frames.get(timestamp)
            if not frame or not verify_jpeg_file(destination, frame.sha256):
                temporary = root / "extract.pending.jpg"
                started = time.monotonic()
                actual = self.native.extract(
                    media, timestamp, temporary, lambda: self._check(job_id)
                )
                data = temporary.read_bytes()
                width, height = jpeg_dimensions(data, self.settings.capture_max_pixels)
                if (width, height) != (stream.width, stream.height):
                    raise CaptureError("Screenshot dimensions differ from native media")
                frame = CaptureFrame(
                    timestamp=timestamp,
                    actual_time=actual,
                    width=width,
                    height=height,
                    strategy="ffmpeg",
                    seek_ms=0,
                    capture_ms=(time.monotonic() - started) * 1000,
                    sha256=hashlib.sha256(data).hexdigest(),
                    size=len(data),
                )
                with self.repository.stream_transaction() as tx:
                    current = tx.stream_job(job_id)
                    if current.status != "extracting" or current.desired_state != "running":
                        raise ProcessingInterrupted()
                    durable_replace(temporary, destination)
                    tx.add_frame(job_id, frame)
            captured.append(timestamp)

            def progress(j: StreamJob) -> None:
                j.captured = captured.copy()
                p = j.processing
                p.extracted_frames = len(captured)
                p.extraction_percent = len(captured) * 100 / len(j.timestamps)
                elapsed = max(0.001, time.time() - (p.stage_started_at or time.time()))
                p.frames_per_second = len(captured) / elapsed
                p.eta = format_timestamp((len(j.timestamps) - len(captured)) / p.frames_per_second)

            self._update(job_id, progress)
        self._update(
            job_id,
            lambda j: setattr(j.processing, "extraction_elapsed", j.processing.stage_elapsed),
        )
        self._stage(job_id, "generating_pdf")

    def _pdf(self, job_id: str, root: Path, pending: Path) -> None:
        job = self.controller.get(job_id)
        with self.repository.stream_transaction() as tx:
            frames = tx.frames(job_id)
        if [f.timestamp for f in frames] != job.timestamps or any(
            not verify_jpeg_file(root / f"{f.timestamp}.jpg", f.sha256) for f in frames
        ):
            raise CaptureError("Screenshot schedule is incomplete; retry extraction")

        def progress(done: int, total: int) -> None:
            self._check(job_id)
            self._update(job_id, lambda j: setattr(j.processing, "pdf_percent", done * 100 / total))

        result = PyMuPdfGenerator().generate(
            [
                PdfImageInput(
                    image_path=root / f"{f.timestamp}.jpg", timestamp_seconds=f.actual_time
                )
                for f in frames
            ],
            PdfDocumentMetadata(
                title=job.request.title,
                youtube_video_id=job.request.youtube_video_id,
                source_url=f"https://www.youtube.com/watch?v={job.request.youtube_video_id}",
            ),
            pending,
            config=PdfConfig(
                compression="lossless", min_free_disk_mb=self.settings.capture_min_free_disk_mb
            ),
            on_progress=progress,
        )
        job.pdf_size = result.file_size_bytes
        verify_archive(pending, self.archive_job(job), frames)
        with self.repository.stream_transaction() as tx:
            current = tx.stream_job(job_id)
            if current.status != "generating_pdf" or current.desired_state != "running":
                raise ProcessingInterrupted()
            durable_replace(pending, root / "capture.pdf")
            current.pdf_size = result.file_size_bytes
            current.status = "completed"
            current.failure_reason = None
            current.processing.pdf_percent = 100
            current.processing.eta = "00:00:00"
            current.updated_at = time.time()
            current.processing.stage_elapsed = format_timestamp(
                current.updated_at - (current.processing.stage_started_at or current.updated_at)
            )
            current.processing.pdf_elapsed = current.processing.stage_elapsed
            current.processing.overall_elapsed = format_timestamp(
                current.updated_at - (current.processing.started_at or current.updated_at)
            )
            tx.save_stream(current)

    def _cleanup(self, job: StreamJob) -> None:
        with self.repository.stream_transaction() as tx:
            current = tx.stream_job(job.id)
            if current.status != "completed" or current.video_cleaned:
                return
            verify_archive(
                self.capture._pdf_file_path(job.id), self.archive_job(current), tx.frames(job.id)
            )
            (self.transfer.root / f"{job.id}.video").unlink(missing_ok=True)
            descriptor = os.open(self.transfer.root, os.O_RDONLY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
            current.video_cleaned = True
            tx.save_stream(current)
