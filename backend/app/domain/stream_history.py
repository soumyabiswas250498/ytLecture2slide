"""Safe, low-volume lifecycle events derived from committed job changes."""

from typing import Literal

from pydantic import Field

from app.domain.capture import CaptureInput
from app.domain.stream import StreamJob
from app.domain.stream_readiness import READINESS_EXPIRED, READINESS_REASONS

SAFE_FAILURES = (
    frozenset(
        {
            "retention_limit",
            "incomplete_download",
            "invalid_media",
            "download_stalled",
            "auth_required",
            "security_verification",
            "video_unavailable",
            "unsupported_playback",
            "protected_content",
            "invalid_duration",
            "download_network_error",
            "worker_disconnected",
            "frame_observation_timeout",
            "session_request_timeout",
            "session_attestation_timeout",
            "upload_interrupted",
            "media_missing",
            "processing_failure",
        }
    )
    | READINESS_REASONS
    | {READINESS_EXPIRED, "video_metadata_mismatch"}
    | frozenset(f"upload_http_{status}" for status in range(400, 600))
)


class Availability(CaptureInput):
    selected_workers: int = Field(ge=1, le=4)
    effective_capacity: int = Field(ge=0, le=4)
    active_workers: int = Field(ge=0, le=4)
    enabled: bool


class ExecutionEvent(CaptureInput):
    id: int
    job_id: str
    at: float
    severity: Literal["info", "warning", "error"]
    stage: str
    message: str


class EventPage(CaptureInput):
    items: list[ExecutionEvent]
    next_cursor: int | None


def lifecycle_events(previous: StreamJob | None, job: StreamJob) -> list[tuple[str, str]]:
    events: list[tuple[str, str]] = []
    if previous is None:
        return [("info", "Job created")]
    if job.assignment_generation != previous.assignment_generation and job.lease_expires_at:
        events.append(("info", f"Worker assigned (generation {job.assignment_generation})"))
    if job.command and (not previous.command or job.command.id != previous.command.id):
        events.append(("info", f"Command requested: {job.command.action}"))
    if job.status != previous.status:
        messages = {
            "preparing": "Preparing download attempt",
            "downloading": "Download started",
            "downloaded": "Download completed; complete media retained",
            "uploading": "Upload started",
            "uploaded": "Upload completed; durable receipt verified",
            "validating": "Media validation started",
            "extracting": "Screenshot extraction started",
            "generating_pdf": "PDF generation started",
            "completed": "PDF generated and validated",
        }
        events.append(("info", messages.get(job.status, f"State changed: {job.status}")))
        if previous.status == "extracting" and job.status == "generating_pdf":
            events.append(("info", f"Screenshot extraction completed: {len(job.captured)} frames"))
    if job.retry_count > previous.retry_count or (
        job.failure_reason and job.failure_reason != previous.failure_reason
    ):
        # External exception text may contain URLs/secrets. Persist only bounded machine codes.
        reason = job.failure_reason or "processing_failure"
        safe = reason if reason in SAFE_FAILURES else "processing_failure"
        events.append(("error" if job.status == "failed" else "warning", f"Failure: {safe}"))
    if job.processing.validation != previous.processing.validation:
        events.append(("info", f"Media validation: {job.processing.validation}"))
    if job.video_cleaned and not previous.video_cleaned:
        events.append(("info", "Temporary source video cleaned after verified PDF"))
    return events
