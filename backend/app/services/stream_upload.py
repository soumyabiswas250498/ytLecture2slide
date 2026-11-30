"""Complete-file streaming storage. Durable manifests bridge file/SQLite crash windows."""

import asyncio
import fcntl
import hashlib
import logging
import shutil
from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO
from uuid import uuid4

from pydantic import Field
from starlette.concurrency import run_in_threadpool

from app.domain.capture import CaptureError, CaptureInput
from app.domain.stream import StreamJob
from app.infrastructure.capture_images import durable_replace
from app.services.stream import StreamService

logger = logging.getLogger(__name__)


class UploadMetadata(CaptureInput):
    size: int = Field(gt=0)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    assignment_generation: int = Field(ge=1)


class MediaReceipt(CaptureInput):
    id: str
    job_id: str
    installation: str
    worker: str
    generation: int
    size: int
    sha256: str


class StreamUploadService:
    def __init__(self, controller: StreamService) -> None:
        self.controller = controller
        self.settings = controller.settings
        self.root = self.settings.storage_dir / "stream-videos"
        self.partial = self.root / "temporary"
        self.partial.mkdir(parents=True, exist_ok=True)

    @contextmanager
    def lock(self, name: str, *, blocking: bool = False) -> Iterator[int]:
        # Lock files persist: unlinking them could allow two locks on different inodes.
        with (self.partial / f"{name}.lock").open("a+b") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
            except BlockingIOError as exc:
                raise CaptureError("Video transfer already active", 409) from exc
            try:
                yield handle.fileno()
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def _check(self, owner: str, worker: str, job: str, generation: int) -> StreamJob:
        return self.controller.validate_upload(job, owner, worker, generation)

    def _reserve(self, job: str, size: int) -> None:
        with self.lock("storage", blocking=True):
            used = sum(path.stat().st_size for path in self.root.glob("*.video"))
            reserved = sum(int(path.read_text()) for path in self.partial.glob("*.reserve"))
            if used + reserved + size > self.settings.stream_storage_max_bytes:
                raise CaptureError("Backend video storage limit exceeded", 507)
            free = shutil.disk_usage(self.root).free
            if free - reserved - size < self.settings.stream_min_free_disk_mb * 1024 * 1024:
                raise CaptureError("Insufficient backend disk space", 507)
            (self.partial / f"{job}.reserve").write_text(str(size))

    def _existing(self, job: str, metadata: UploadMetadata) -> MediaReceipt | None:
        path = self.root / f"{job}.json"
        if not path.exists():
            return None
        receipt = MediaReceipt.model_validate_json(path.read_bytes())
        if (receipt.size, receipt.sha256) != (metadata.size, metadata.sha256):
            raise CaptureError("Video already stored with different content")
        video = self.root / f"{job}.video"
        if not self._verify(video, receipt):
            raise CaptureError("Stored video integrity check failed; file preserved", 409)
        return receipt

    @staticmethod
    def _verify(path: Path, receipt: MediaReceipt) -> bool:
        if path.is_symlink() or not path.is_file() or path.stat().st_size != receipt.size:
            return False
        with path.open("rb") as handle:
            return hashlib.file_digest(handle, "sha256").hexdigest() == receipt.sha256

    def _write(
        self, handle: BinaryIO, chunk: bytes, owner: str, worker: str, job: str, generation: int
    ) -> None:
        self._check(owner, worker, job, generation)
        if shutil.disk_usage(self.root).free - len(chunk) < (
            self.settings.stream_min_free_disk_mb * 1024 * 1024
        ):
            raise CaptureError("Insufficient backend disk space", 507)
        handle.write(chunk)

    def _publish(self, part: Path, receipt: MediaReceipt) -> None:
        with self.lock("storage", blocking=True):
            destination = self.root / f"{receipt.job_id}.video"
            if destination.exists():
                # A crash after rename but before manifest publication leaves recoverable media.
                if not self._verify(destination, receipt):
                    raise CaptureError("Unreconciled video differs; preserved for operator review")
            else:
                durable_replace(part, destination)
            manifest = self.partial / f"{receipt.job_id}.receipt"
            try:
                manifest.write_text(receipt.model_dump_json())
                durable_replace(manifest, self.root / f"{receipt.job_id}.json")
            finally:
                manifest.unlink(missing_ok=True)
            (self.partial / f"{receipt.job_id}.reserve").unlink(missing_ok=True)

    async def receive(
        self,
        owner: str,
        worker: str,
        job: str,
        metadata: UploadMetadata,
        body: AsyncIterator[bytes],
    ) -> StreamJob:
        if metadata.size > self.settings.stream_max_upload_bytes:
            raise CaptureError("Video exceeds configured upload limit", 413)
        part = self.partial / f"{job}.part"
        reservation = self.partial / f"{job}.reserve"
        with self.lock(job):
            current = await run_in_threadpool(
                self._check, owner, worker, job, metadata.assignment_generation
            )
            existing = await run_in_threadpool(self._existing, job, metadata)
            if existing:
                return await run_in_threadpool(
                    self.controller.acknowledge_media_receipt,
                    job,
                    owner,
                    worker,
                    metadata.assignment_generation,
                    existing.id,
                    existing.size,
                )
            if current.receipt_id:
                raise CaptureError("Durable video receipt missing; operator review required")
            try:
                await run_in_threadpool(self._reserve, job, metadata.size)
                digest = hashlib.sha256()
                received = 0
                with part.open("wb") as handle:
                    while True:
                        try:
                            chunk = await asyncio.wait_for(
                                anext(body), timeout=self.settings.stream_upload_idle_seconds
                            )
                        except StopAsyncIteration:
                            break
                        except TimeoutError as exc:
                            raise CaptureError(
                                "Upload interrupted: request body timed out", 408
                            ) from exc
                        received += len(chunk)
                        if received > metadata.size:
                            raise CaptureError("Upload exceeds declared size", 422)
                        await run_in_threadpool(
                            self._write,
                            handle,
                            chunk,
                            owner,
                            worker,
                            job,
                            metadata.assignment_generation,
                        )
                        digest.update(chunk)
                if received != metadata.size or digest.hexdigest() != metadata.sha256:
                    raise CaptureError("Upload size or SHA-256 mismatch", 422)
                await run_in_threadpool(
                    self._check, owner, worker, job, metadata.assignment_generation
                )
                receipt = MediaReceipt(
                    id=str(uuid4()),
                    job_id=job,
                    installation=owner,
                    worker=worker,
                    generation=metadata.assignment_generation,
                    size=received,
                    sha256=metadata.sha256,
                )
                await run_in_threadpool(self._publish, part, receipt)
                return await run_in_threadpool(
                    self.controller.acknowledge_media_receipt,
                    job,
                    owner,
                    worker,
                    metadata.assignment_generation,
                    receipt.id,
                    receipt.size,
                )
            except OSError as exc:
                logger.exception("Video storage failed", extra={"job_id": job})
                raise CaptureError(
                    "Backend storage unavailable; retained media can be retried", 507
                ) from exc
            finally:
                part.unlink(missing_ok=True)
                reservation.unlink(missing_ok=True)

    def receipt(self, job_id: str) -> MediaReceipt:
        job = self.controller.get(job_id)
        path = self.root / f"{job_id}.json"
        if not path.is_file():
            raise CaptureError("Verified video receipt not found", 404)
        receipt = MediaReceipt.model_validate_json(path.read_bytes())
        if receipt.id != job.receipt_id:
            raise CaptureError("Stored video awaiting controller reconciliation")
        if not job.video_cleaned and not self._verify(self.root / f"{job_id}.video", receipt):
            raise CaptureError("Stored video integrity check failed; file preserved")
        return receipt

    def recover(self) -> None:
        for pattern in ("*.part", "*.reserve", "*.receipt"):
            for path in self.partial.glob(pattern):
                with self.lock(path.stem):
                    path.unlink()
        for path in self.root.glob("*.json"):
            receipt = MediaReceipt.model_validate_json(path.read_bytes())
            current = self.controller.get(receipt.job_id)
            if current.video_cleaned or current.status == "completed":
                continue
            if not self._verify(self.root / f"{receipt.job_id}.video", receipt):
                logger.error("Stored video integrity failure", extra={"job_id": receipt.job_id})
                continue
            try:
                self.controller.acknowledge_media_receipt(
                    receipt.job_id,
                    receipt.installation,
                    receipt.worker,
                    receipt.generation,
                    receipt.id,
                    receipt.size,
                )
            except CaptureError:
                # Pause, cancellation and expired leases retain verified files for reconciliation.
                logger.info(
                    "Verified video awaiting reconciliation", extra={"job_id": receipt.job_id}
                )
