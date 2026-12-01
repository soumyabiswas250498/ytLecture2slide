"""Seed explicitly requested isolated dashboard verification data (no live services)."""

import argparse
import hashlib
import time
from datetime import UTC, datetime
from uuid import uuid4

import pymupdf
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.domain.capture import CaptureFrame, CaptureJob, CaptureRequest
from app.domain.videos import LivestreamStatus
from app.infrastructure.capture_models import CaptureFrameRecord, CaptureJobRecord
from app.infrastructure.database import create_database_engine, session_factory
from app.repositories.videos import VideoRepository


def seed_historical_capture(settings: Settings, sessions: sessionmaker[Session]) -> None:
    """Install a pre-existing Canvas artifact fixture; never use retired HTTP acquisition."""
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 854, 480), False)
    pixmap.set_rect(pixmap.irect, (30, 60, 100))
    jpeg = bytes(pixmap.tobytes("jpeg", jpg_quality=85))
    now = time.time()
    job = CaptureJob(
        id=str(uuid4()),
        request=CaptureRequest(
            request_id=uuid4(),
            video_id="e2ehist0001",
            title="Historical Canvas fixture",
            duration=120,
            authorized=True,
        ),
        status="failed",
        timestamps=[0, 60],
        captured=[0, 60],
        missing_timestamps=[],
        progress_percent=100,
        created_at=now,
        updated_at=now,
    )
    root = settings.storage_dir / "chrome-capture-poc" / job.id
    root.mkdir(parents=True)
    with sessions.begin() as session:
        session.add(
            CaptureJobRecord(
                id=job.id,
                processing_mode="canvas",
                request_id=str(job.request.request_id),
                youtube_video_id=job.request.video_id,
                status=job.status,
                assignment_generation=0,
                created_at=now,
                updated_at=now,
                payload=job.model_dump_json(),
            )
        )
        session.flush()
        for timestamp in job.timestamps:
            (root / f"{timestamp}.jpg").write_bytes(jpeg)
            frame = CaptureFrame(
                timestamp=timestamp,
                actual_time=timestamp,
                width=854,
                height=480,
                seek_ms=0,
                capture_ms=0,
                size=len(jpeg),
                sha256=hashlib.sha256(jpeg).hexdigest(),
            )
            session.add(
                CaptureFrameRecord(
                    job_id=job.id, timestamp=timestamp, payload=frame.model_dump_json()
                )
            )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-test-data", action="store_true", required=True)
    parser.parse_args()
    settings = Settings()
    assert settings.database_path is not None
    engine = create_database_engine(settings.database_path)
    try:
        sessions = session_factory(engine)
        seed_historical_capture(settings, sessions)
        videos = VideoRepository(sessions)
        for yt_id, title in [
            ("e2eclip0001", "Phase 8.2E capture fixture"),
            ("e2eclip0002", "Phase 8.2E excluded fixture"),
            ("e2eclip0003", "Phase 9.5 stream fixture"),
        ]:
            entity, _ = videos.create_or_skip(
                channel_id=None,
                youtube_video_id=yt_id,
                title=title,
                description="Isolated test metadata; not a real lecture.",
                video_url=f"https://www.youtube.com/watch?v={yt_id}",
                thumbnail_url=None,
                duration_seconds=120,
                published_at=datetime.now(UTC),
                livestream_status=LivestreamStatus.NONE,
                discovered_at=datetime.now(UTC),
                is_excluded=yt_id == "e2eclip0002",
                excluded_keywords=["fixture exclusion"] if yt_id == "e2eclip0002" else [],
            )
            print(f"{entity.id}: {entity.title}")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
