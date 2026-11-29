"""Missing-frame detection, instruction batching, and retry scheduling helpers."""

from dataclasses import dataclass
from pathlib import Path

from app.domain.capture import (
    CaptureFrame,
    CaptureJob,
    FailureCategory,
    FrameRetryState,
    classify_failure_reason,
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


def select_instruction_batch(
    missing_timestamps: list[int],
    retry_states: list[FrameRetryState],
    *,
    now: float,
    batch_size: int,
) -> tuple[list[int], float | None]:
    """Return bounded chronological timestamps eligible for capture and earliest pending retry."""
    by_ts = {state.timestamp: state for state in retry_states}
    eligible: list[int] = []
    earliest_retry: float | None = None
    for ts in sorted(missing_timestamps):
        state = by_ts.get(ts)
        if state is None:
            eligible.append(ts)
        elif state.exhausted or not state.retryable:
            continue
        elif state.next_retry_at is not None and state.next_retry_at > now:
            if earliest_retry is None or state.next_retry_at < earliest_retry:
                earliest_retry = state.next_retry_at
            continue
        else:
            eligible.append(ts)
        if len(eligible) >= batch_size:
            break
    return eligible, earliest_retry


def retry_delay(attempt_count: int, base_delay_seconds: float, max_delay_seconds: float) -> float:
    """Shared bounded backoff for startup and timestamp failures."""
    return float(min(base_delay_seconds * (2 ** (attempt_count - 1)), max_delay_seconds))


def compute_retry_update(
    existing: FrameRetryState | None,
    *,
    timestamp: int,
    reason: str,
    now: float,
    max_retries: int,
    base_delay_seconds: float,
    max_delay_seconds: float,
) -> tuple[FrameRetryState, FailureCategory]:
    """Compute next per-timestamp retry state using bounded exponential backoff."""
    category = classify_failure_reason(reason)
    attempt_count = (existing.attempt_count if existing is not None else 0) + 1

    if category == "intervention_required":
        state = FrameRetryState(
            timestamp=timestamp,
            attempt_count=attempt_count,
            last_failure_reason=reason,
            failure_category=category,
            next_retry_at=None,
            retryable=False,
            exhausted=False,
            updated_at=now,
        )
        return state, category

    if category == "permanent" or attempt_count > max_retries:
        state = FrameRetryState(
            timestamp=timestamp,
            attempt_count=attempt_count,
            last_failure_reason=reason,
            failure_category=category,
            next_retry_at=None,
            retryable=False,
            exhausted=True,
            updated_at=now,
        )
        return state, category

    delay = retry_delay(attempt_count, base_delay_seconds, max_delay_seconds)
    state = FrameRetryState(
        timestamp=timestamp,
        attempt_count=attempt_count,
        last_failure_reason=reason,
        failure_category=category,
        next_retry_at=now + delay,
        retryable=True,
        exhausted=False,
        updated_at=now,
    )
    return state, category
