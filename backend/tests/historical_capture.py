"""Seed pre-existing Canvas artifacts without reviving retired acquisition APIs."""

import hashlib
import time
from uuid import uuid4

from fastapi.testclient import TestClient

from app.domain.capture import CaptureFrame, CaptureJob, CaptureRequest, generate_schedule
from app.infrastructure.capture_images import jpeg_dimensions, publish_bytes
from app.infrastructure.capture_models import CaptureJobRecord
from app.services.capture import CaptureService


def seed_capture(
    client: TestClient,
    *,
    video_id: str = "canvas00001",
    title: str = "Historical Canvas",
    duration: float = 125,
    video_db_id: int | None = None,
    jpeg: bytes | None = None,
) -> CaptureJob:
    service: CaptureService = client.app.state.capture_service  # type: ignore[attr-defined]
    now = time.time()
    interval = service.settings.capture_interval_seconds
    schedule = generate_schedule(duration, interval)
    job = CaptureJob(
        id=str(uuid4()),
        request=CaptureRequest(
            request_id=uuid4(),
            video_id=video_id,
            title=title,
            duration=duration,
            authorized=True,
            interval_seconds=interval,
        ),
        video_db_id=video_db_id,
        interval_seconds=interval,
        status="failed" if jpeg else "queued",
        timestamps=schedule,
        captured=schedule if jpeg else [],
        missing_timestamps=[] if jpeg else schedule,
        progress_percent=100 if jpeg else 0,
        created_at=now,
        updated_at=now,
    )
    with service.repository.transaction() as tx:
        tx.session.add(
            CaptureJobRecord(
                id=job.id,
                processing_mode="canvas",
                request_id=str(job.request.request_id),
                video_id=video_db_id,
                youtube_video_id=video_id,
                status=job.status,
                assignment_generation=0,
                created_at=now,
                updated_at=now,
                payload=job.model_dump_json(),
            )
        )
        tx.session.flush()
        if jpeg:
            width, height = jpeg_dimensions(jpeg, service.settings.capture_max_pixels)
            for timestamp in schedule:
                publish_bytes(service._frame_path(job.id, timestamp), jpeg)
                tx.add_frame(
                    job.id,
                    CaptureFrame(
                        timestamp=timestamp,
                        actual_time=timestamp,
                        width=width,
                        height=height,
                        seek_ms=0,
                        capture_ms=0,
                        sha256=hashlib.sha256(jpeg).hexdigest(),
                        size=len(jpeg),
                    ),
                )
    return job
