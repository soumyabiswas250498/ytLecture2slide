"""Seed explicitly requested isolated dashboard verification data (no live services)."""

import argparse
from datetime import UTC, datetime

from app.core.config import Settings
from app.domain.videos import LivestreamStatus
from app.infrastructure.database import create_database_engine, session_factory
from app.repositories.videos import VideoRepository


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-test-data", action="store_true", required=True)
    parser.parse_args()
    settings = Settings()
    assert settings.database_path is not None
    engine = create_database_engine(settings.database_path)
    try:
        videos = VideoRepository(session_factory(engine))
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
