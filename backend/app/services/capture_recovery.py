"""Historical frame integrity and shared bounded retry backoff."""

from dataclasses import dataclass
from pathlib import Path

from app.domain.capture import (
    CaptureFrame,
    CaptureJob,
)
from app.infrastructure.capture_images import verify_jpeg_file


@dataclass(frozen=True)
class FrameCompleteness:
    valid_committed: list[int]
    missing_timestamps: list[int]
    corrupted_timestamps: list[int]
    progress_percent: float


def inspect_job_frames(
    job: CaptureJob, frames: list[CaptureFrame], job_dir: Path
) -> FrameCompleteness:
    """Determine valid committed frames and missing/corrupted timestamps from disk and DB."""
    valid_set: set[int] = set()
    corrupted: list[int] = []
    expected_set = set(job.timestamps)
    for frame in frames:
        if frame.timestamp not in expected_set:
            continue
        image_path = job_dir / f"{frame.timestamp}.jpg"
        if verify_jpeg_file(image_path, frame.sha256):
            valid_set.add(frame.timestamp)
        else:
            corrupted.append(frame.timestamp)

    valid_committed = sorted(valid_set)
    missing = [ts for ts in sorted(job.timestamps) if ts not in valid_set]
    total = len(job.timestamps)
    progress = round((len(valid_committed) / total) * 100.0, 2) if total > 0 else 0.0
    return FrameCompleteness(
        valid_committed=valid_committed,
        missing_timestamps=missing,
        corrupted_timestamps=sorted(corrupted),
        progress_percent=progress,
    )


def retry_delay(attempt_count: int, base_delay_seconds: float, max_delay_seconds: float) -> float:
    """Shared bounded backoff for startup and timestamp failures."""
    return float(min(base_delay_seconds * (2 ** (attempt_count - 1)), max_delay_seconds))
