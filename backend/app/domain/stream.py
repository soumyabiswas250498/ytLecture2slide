"""Backend-owned stream lifecycle and REST worker contracts."""

from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.domain.capture import CaptureError, CaptureInput

StreamStatus = Literal[
    "queued",
    "preparing",
    "downloading",
    "downloaded",
    "uploading",
    "uploaded",
    "validating",
    "extracting",
    "generating_pdf",
    "completed",
    "paused",
    "retrying",
    "cancelled",
    "failed",
    "awaiting_user_action",
]
StreamAction = Literal["start", "pause", "resume", "cancel", "retry"]
ExecutionStage = Literal["preparing", "downloading", "downloaded", "uploading"]
STAGES = (
    "queued",
    "preparing",
    "downloading",
    "downloaded",
    "uploading",
    "uploaded",
    "validating",
    "extracting",
    "generating_pdf",
    "completed",
)
TERMINAL = frozenset({"completed", "cancelled"})
TRANSITIONS: dict[str, frozenset[str]] = {
    stage: frozenset(
        {STAGES[index + 1], "paused", "retrying", "failed", "cancelled", "awaiting_user_action"}
    )
    for index, stage in enumerate(STAGES[:-1])
}
TRANSITIONS["queued"] = TRANSITIONS["queued"] | {"downloaded"}
TRANSITIONS.update(
    {
        "completed": frozenset(),
        "cancelled": frozenset(),
        "paused": frozenset(
            {
                "retrying",
                "failed",
                "awaiting_user_action",
                "queued",
                "preparing",
                "downloaded",
                "uploading",
                "uploaded",
                "validating",
                "extracting",
                "generating_pdf",
                "cancelled",
            }
        ),
        "retrying": frozenset(
            {
                "queued",
                "preparing",
                "downloaded",
                "uploading",
                "paused",
                "cancelled",
                "failed",
                "awaiting_user_action",
            }
        ),
        "failed": frozenset({"retrying", "cancelled"}),
        "awaiting_user_action": frozenset(
            {"queued", "preparing", "downloaded", "uploading", "paused", "cancelled"}
        ),
    }
)


def validate_transition(current: str, target: str) -> None:
    if current != target and target not in TRANSITIONS.get(current, frozenset()):
        raise CaptureError(f"Invalid stream transition from {current} to {target}")


class StreamCreate(CaptureInput):
    request_id: UUID
    youtube_video_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{11}$")
    title: str = Field(min_length=1, max_length=512)
    authorized: Literal[True]
    interval_seconds: int | None = Field(default=None, ge=1, le=3600)


class TransferProgress(CaptureInput):
    bytes: int = Field(default=0, ge=0)
    total_bytes: int | None = Field(default=None, gt=0)
    percent: float | None = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    bytes_per_second: float | None = Field(default=None, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def consistent(self) -> "TransferProgress":
        if self.total_bytes is None and self.percent is not None:
            raise ValueError("Percentage requires a known total")
        if self.total_bytes is not None:
            if self.bytes > self.total_bytes:
                raise ValueError("Transferred bytes exceed total")
            calculated = self.bytes * 100 / self.total_bytes
            if self.percent is not None and abs(self.percent - calculated) > 0.1:
                raise ValueError("Percentage disagrees with byte counts")
            self.percent = calculated
        return self


class StreamProgress(CaptureInput):
    stage: ExecutionStage
    download: TransferProgress = Field(default_factory=TransferProgress)
    upload: TransferProgress = Field(default_factory=TransferProgress)
    stage_elapsed_seconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    overall_elapsed_seconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    estimated_remaining_seconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    width: int | None = Field(default=None, ge=1, le=7680)
    height: int | None = Field(default=None, ge=1, le=4320)


class StreamCommand(CaptureInput):
    id: str
    action: StreamAction
    assignment_generation: int
    requested_at: float
    acknowledged_at: float | None = None
    invalidated_at: float | None = None


class ProcessingProgress(CaptureInput):
    format_name: str | None = None
    validation_elapsed: str | None = None
    extraction_elapsed: str | None = None
    pdf_elapsed: str | None = None
    validation: Literal["pending", "validating", "valid", "failed"] = "pending"
    total_frames: int = 0
    extracted_frames: int = 0
    extraction_percent: float = 0
    pdf_percent: float = 0
    frames_per_second: float | None = None
    stage_started_at: float | None = None
    started_at: float | None = None
    stage_elapsed: str = "00:00:00"
    overall_elapsed: str = "00:00:00"
    eta: str | None = None
    duration: float | None = None
    width: int | None = None
    height: int | None = None


class StreamJob(CaptureInput):
    id: str
    request: StreamCreate
    video_db_id: int | None = None
    mode: Literal["stream"] = "stream"
    status: StreamStatus = "queued"
    desired_state: Literal["running", "paused", "cancelled"] = "running"
    command: StreamCommand | None = None
    assigned_installation_id: str | None = None
    assigned_worker_id: str | None = None
    assignment_generation: int = 0
    lease_expires_at: float | None = None
    retained_media_id: str | None = None
    media_installation_id: str | None = None
    receipt_id: str | None = None
    suspended_stage: StreamStatus | None = None
    readiness_wait_started_at: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    readiness_deadline_at: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    readiness_check_count: int = Field(default=0, ge=0)
    retry_count: int = 0
    next_retry_at: float | None = None
    failure_reason: str | None = None
    progress: StreamProgress | None = None
    created_at: float
    updated_at: float
    progress_saved_at: float = 0
    processing: ProcessingProgress = Field(default_factory=ProcessingProgress)
    timestamps: list[int] = Field(default_factory=list)
    captured: list[int] = Field(default_factory=list)
    pdf_size: int = 0
    video_cleaned: bool = False


class AssignmentRef(CaptureInput):
    assignment_generation: int = Field(ge=1)


class StreamReport(AssignmentRef):
    progress: StreamProgress | None = None
    result: Literal["download_complete", "upload_complete", "failure", "media_missing"] | None = (
        None
    )
    retained_media_id: str | None = Field(default=None, min_length=1, max_length=256)
    failure_reason: str | None = Field(default=None, min_length=1, max_length=120)
    command_id: str | None = Field(default=None, max_length=36)

    @model_validator(mode="after")
    def complete_result(self) -> "StreamReport":
        if self.result == "download_complete" and self.retained_media_id is None:
            raise ValueError("Download completion requires retained media identity")
        if self.result == "failure" and self.failure_reason is None:
            raise ValueError("Failure requires a reason")
        return self


class StreamInstructions(CaptureInput):
    job: StreamJob | None = None
    reason: str | None = None
    heartbeat_interval_seconds: int
    retry_at: float | None = None
    next_stage: ExecutionStage | None = None
    media_receipt_required: bool = True
    byte_resume_supported: Literal[False] = False


class StreamControl(CaptureInput):
    job_ids: list[UUID] = Field(min_length=1, max_length=200)
    action: StreamAction


class StreamQueueControl(CaptureInput):
    running: bool
