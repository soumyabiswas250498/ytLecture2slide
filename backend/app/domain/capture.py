"""Chrome capture orchestration contracts, independent of HTTP and persistence."""

import math
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

CaptureStatus = Literal[
    "queued",
    "assigned",
    "capturing",
    "retrying",
    "paused",
    "awaiting_user_action",
    "generating_pdf",
    "completed",
    "failed",
    "cancelled",
]
CaptureStrategy = Literal["canvas", "tab", "visible", "ffmpeg"]
WorkerStatus = Literal["idle", "assigned", "capturing", "offline", "error"]
FailureCategory = Literal["transient", "intervention_required", "permanent"]

CAPTURE_INTERVAL = 60
SUPPORTED_CAPTURE_HEIGHTS = frozenset({360, 480, 720})

UNFINISHED_JOB_STATUSES: frozenset[CaptureStatus] = frozenset(
    {
        "queued",
        "assigned",
        "capturing",
        "retrying",
        "paused",
        "awaiting_user_action",
        "generating_pdf",
    }
)

ACTIVE_WORKER_JOB_STATUSES: frozenset[CaptureStatus] = frozenset(
    {"assigned", "capturing", "retrying"}
)

JOB_STATE_TRANSITIONS: dict[CaptureStatus, frozenset[CaptureStatus]] = {
    "queued": frozenset(
        {"assigned", "capturing", "paused", "awaiting_user_action", "failed", "cancelled"}
    ),
    "assigned": frozenset(
        {"capturing", "queued", "retrying", "paused", "awaiting_user_action", "failed", "cancelled"}
    ),
    "capturing": frozenset(
        {
            "retrying",
            "paused",
            "awaiting_user_action",
            "generating_pdf",
            "completed",
            "failed",
            "cancelled",
            "queued",
        }
    ),
    "retrying": frozenset(
        {
            "assigned",
            "capturing",
            "paused",
            "awaiting_user_action",
            "generating_pdf",
            "failed",
            "cancelled",
            "queued",
        }
    ),
    "paused": frozenset({"queued", "assigned", "capturing", "awaiting_user_action", "cancelled"}),
    "awaiting_user_action": frozenset(
        {"queued", "assigned", "capturing", "paused", "cancelled", "failed"}
    ),
    "generating_pdf": frozenset({"completed", "failed", "cancelled"}),
    "completed": frozenset({"generating_pdf"}),
    "failed": frozenset({"queued", "assigned", "capturing", "generating_pdf", "cancelled"}),
    "cancelled": frozenset(),
}

TRANSIENT_FAILURE_REASONS = frozenset(
    {
        "buffering_timeout",
        "stale_frame",
        "network_error",
        "upload_interrupted",
        "worker_disconnected",
        "seek_timeout",
    }
)
INTERVENTION_REQUIRED_REASONS = frozenset(
    {
        "auth_required",
        "security_verification",
        "unsupported_playback",
        "protected_content",
        "consent_dialog",
    }
)
PERMANENT_FAILURE_REASONS = frozenset(
    {
        "video_unavailable",
        "invalid_duration",
        "excluded_video",
        "invalid_schedule",
    }
)


class CaptureError(Exception):
    def __init__(self, message: str, status_code: int = 409) -> None:
        super().__init__(message)
        self.status_code = status_code


def validate_job_transition(current: CaptureStatus, target: CaptureStatus) -> None:
    if current == target:
        return
    if target not in JOB_STATE_TRANSITIONS.get(current, frozenset()):
        raise CaptureError(f"Invalid capture state transition from {current} to {target}", 409)


def classify_failure_reason(reason: str) -> FailureCategory:
    normalized = reason.strip().lower()
    if normalized in INTERVENTION_REQUIRED_REASONS:
        return "intervention_required"
    if normalized in PERMANENT_FAILURE_REASONS:
        return "permanent"
    return "transient"


def generate_schedule(duration: float, interval_seconds: int = CAPTURE_INTERVAL) -> list[int]:
    if duration <= 0 or math.isnan(duration) or math.isinf(duration):
        raise ValueError("Duration must be a finite positive number")
    if interval_seconds < 1:
        raise ValueError("Interval seconds must be at least 1")
    return list(range(0, math.ceil(duration), interval_seconds))


class CaptureInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CaptureRequest(CaptureInput):
    request_id: UUID
    video_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{11}$")
    title: str = Field(min_length=1, max_length=512)
    duration: float = Field(gt=0, le=86400, allow_inf_nan=False)
    authorized: Literal[True]
    interval_seconds: int = Field(default=CAPTURE_INTERVAL, ge=1, le=3600)
    # Explicit sample timestamps allow single-frame / random-seek verification.
    timestamps: list[int] | None = Field(default=None, min_length=1, max_length=1440)

    @model_validator(mode="after")
    def valid_timestamps(self) -> "CaptureRequest":
        if self.timestamps is not None and (
            len(set(self.timestamps)) != len(self.timestamps)
            or any(t < 0 or t >= self.duration for t in self.timestamps)
        ):
            raise ValueError("Sample timestamps must be unique and inside video duration")
        return self

    def schedule(self) -> list[int]:
        if self.timestamps is not None:
            return sorted(self.timestamps)
        return generate_schedule(self.duration, self.interval_seconds)


class QueueVideoSpec(CaptureInput):
    video_db_id: int | None = Field(default=None, ge=1)
    youtube_video_id: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{11}$")
    title: str | None = Field(default=None, min_length=1, max_length=512)
    duration: float | None = Field(default=None, gt=0, le=86400, allow_inf_nan=False)
    timestamps: list[int] | None = Field(default=None, min_length=1, max_length=1440)

    @model_validator(mode="after")
    def require_identifier(self) -> "QueueVideoSpec":
        if self.video_db_id is None and self.youtube_video_id is None:
            raise ValueError("Either video_db_id or youtube_video_id is required")
        return self


class CreateCaptureJobsRequest(CaptureInput):
    videos: list[QueueVideoSpec] = Field(min_length=1, max_length=200)
    interval_seconds: int | None = Field(default=None, ge=1, le=3600)
    regenerate: bool = False
    authorized: Literal[True] = True


class BulkJobSkipItem(CaptureInput):
    identifier: str
    reason: str


class CreateCaptureJobsResponse(CaptureInput):
    created: list["CaptureJob"]
    skipped: list[BulkJobSkipItem] = Field(default_factory=list)


class CaptureFrame(CaptureInput):
    timestamp: int = Field(ge=0, le=86400)
    actual_time: float = Field(ge=0, le=86400, allow_inf_nan=False)
    width: int = Field(ge=1, le=7680)
    height: int = Field(ge=1, le=4320)
    strategy: CaptureStrategy = "canvas"
    seek_ms: float = Field(ge=0, le=300000, allow_inf_nan=False)
    capture_ms: float = Field(ge=0, le=300000, allow_inf_nan=False)
    sha256: str = ""
    size: int = 0
    worker_id: str | None = Field(default=None, min_length=1, max_length=64)
    assignment_generation: int | None = Field(default=None, ge=1)
    reported_duration: float | None = Field(default=None, gt=0, le=86400, allow_inf_nan=False)
    replace_existing: bool = False


class FrameRetryState(CaptureInput):
    timestamp: int = Field(ge=0, le=86400)
    attempt_count: int = Field(default=0, ge=0)
    last_failure_reason: str | None = None
    failure_category: FailureCategory | None = None
    next_retry_at: float | None = None
    retryable: bool = True
    exhausted: bool = False
    updated_at: float = 0.0


class CaptureJob(CaptureInput):
    id: str
    request: CaptureRequest
    video_db_id: int | None = None
    is_excluded: bool = False
    interval_seconds: int = CAPTURE_INTERVAL
    status: CaptureStatus = "queued"
    message: str | None = None
    timestamps: list[int]
    captured: list[int] = Field(default_factory=list)
    missing_timestamps: list[int] = Field(default_factory=list)
    progress_percent: float = 0.0
    elapsed_seconds: float = 0.0
    estimated_remaining_seconds: float | None = None
    assigned_installation_id: str | None = None
    assigned_worker_id: str | None = None
    assignment_generation: int = 0
    lease_expires_at: float | None = None
    pdf_size: int = 0
    screenshots_archived: bool = False
    created_at: float
    updated_at: float
    interventions: int = 0
    startup_failure_count: int = Field(default=0, ge=0)
    startup_next_retry_at: float | None = None
    retry_states: list[FrameRetryState] = Field(default_factory=list)

    @field_validator("status", mode="before")
    @classmethod
    def normalize_legacy_status(cls, value: object) -> object:
        if value == "ready":
            return "queued"
        return value


class WorkerRegistrationRequest(CaptureInput):
    worker_id: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._:-]+$")


class WorkerState(CaptureInput):
    installation_id: str
    worker_id: str
    assigned_job_id: str | None = None
    status: WorkerStatus
    last_heartbeat_at: float
    lease_expires_at: float | None = None
    assignment_generation: int = 0
    last_error: str | None = None
    video_title: str | None = None
    current_timestamp: int | None = None
    captured_count: int = 0
    expected_count: int = 0


class WorkerRegistrationResponse(CaptureInput):
    worker: WorkerState
    heartbeat_interval_seconds: int
    lease_timeout_seconds: int


class WorkerHeartbeatRequest(CaptureInput):
    job_id: str | None = None
    assignment_generation: int | None = Field(default=None, ge=1)
    status: Literal["idle", "assigned", "capturing"] | None = None


class WorkerClaimRequest(CaptureInput):
    reported_duration: float | None = Field(default=None, gt=0, le=86400, allow_inf_nan=False)


class WorkerClaimResponse(CaptureInput):
    assigned: bool
    job: CaptureJob | None = None
    assignment_generation: int | None = None
    lease_expires_at: float | None = None
    missing_timestamps: list[int] = Field(default_factory=list)
    reason: str | None = None


class CaptureInstructionsResponse(CaptureInput):
    job_id: str
    worker_id: str
    assignment_generation: int
    youtube_video_id: str
    status: CaptureStatus
    total_timestamps: int
    committed_count: int
    missing_timestamps: list[int]
    assigned_batch: list[int]
    next_retry_at: float | None = None


class ReportFailureRequest(CaptureInput):
    worker_id: str | None = Field(default=None, min_length=1, max_length=64)
    assignment_generation: int | None = Field(default=None, ge=1)
    timestamp: int | None = Field(default=None, ge=0, le=86400)
    reason: str = Field(min_length=1, max_length=120)
    message: str | None = Field(default=None, max_length=1000)


class RetryFramesRequest(CaptureInput):
    timestamps: list[int] | None = Field(default=None, min_length=1, max_length=1440)


class JobControlRequest(CaptureInput):
    message: str | None = Field(default=None, max_length=1000)
    access_confirmed: bool = False


PairingRequestStatus = Literal["pending", "approved", "rejected", "completed", "expired"]
InstallationStatus = Literal["connected", "revoked"]


class CreatePairingRequest(CaptureInput):
    installation_id: UUID
    secret: str = Field(min_length=32, max_length=256)
    label: str | None = Field(default=None, max_length=128)


class CreatePairingResponse(CaptureInput):
    request_id: str
    expires_at: float


class PollPairingRequest(CaptureInput):
    secret: str = Field(min_length=32, max_length=256)


class PollPairingResponse(CaptureInput):
    status: PairingRequestStatus
    expires_at: float | None = None
    token: str | None = None


class PairingRequestView(CaptureInput):
    request_id: str
    installation_id: str
    label: str | None = None
    status: PairingRequestStatus
    created_at: float
    expires_at: float
    decided_at: float | None = None


class ExtensionInstallationView(CaptureInput):
    installation_id: str
    label: str | None = None
    status: InstallationStatus
    created_at: float
    last_seen_at: float | None = None
    revoked_at: float | None = None
    active_worker_count: int = 0
    last_heartbeat_at: float | None = None


class ExtensionsOverviewResponse(CaptureInput):
    pending_requests: list[PairingRequestView]
    extensions: list[ExtensionInstallationView]


class AdminSessionLoginRequest(CaptureInput):
    token: str = Field(min_length=1, max_length=512)


class AdminSessionStatusResponse(CaptureInput):
    authenticated: bool
