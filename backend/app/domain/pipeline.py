"""Read-only contracts for recorded processing history; no execution or scheduling."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PipelineTriggerType = Literal["manual", "scheduled"]
PipelineRunStatus = Literal[
    "queued",
    "running",
    "completed",
    "completed_with_errors",
    "failed",
    "cancelled",
]
PipelineStage = Literal[
    "idle",
    "discovering",
    "evaluating",
    "downloading",
    "extracting",
    "processing_slides",
    "generating_pdf",
    "validating_pdf",
    "cleaning",
    "completed",
]
PipelineVideoStatus = Literal[
    "pending",
    "running",
    "completed",
    "skipped",
    "excluded",
    "failed",
    "cancelled",
]


class PipelineError(Exception):
    """Base error for pipeline orchestration and scheduling."""


class PipelineNotFoundError(PipelineError):
    """Raised when a requested pipeline run does not exist."""


class PipelineRunLogEntry(BaseModel):
    """Structured execution log line stored with a pipeline run."""

    timestamp: datetime
    level: Literal["INFO", "WARNING", "ERROR"] = "INFO"
    video_id: int | None = None
    stage: str | None = None
    message: str


class PipelineRunVideoState(BaseModel):
    """Per-video execution state within a pipeline run."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    run_id: int
    video_id: int
    video_title: str = ""
    youtube_video_id: str = ""
    status: PipelineVideoStatus = "pending"
    current_stage: PipelineStage = "idle"
    stage_progress: float = 0.0
    retry_count: int = 0
    is_retryable: bool = True
    error: str | None = None
    cleaned: bool = False
    started_at: datetime | None = None
    completed_at: datetime | None = None


class PipelineRunState(BaseModel):
    """Persistent state of a single pipeline execution run."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    trigger_type: PipelineTriggerType
    status: PipelineRunStatus
    current_stage: PipelineStage = "idle"
    current_video_id: int | None = None
    current_video_title: str | None = None
    current_stage_progress: float = 0.0
    total_videos: int = 0
    completed_videos: int = 0
    excluded_videos: int = 0
    skipped_videos: int = 0
    failed_videos: int = 0
    cancelled_videos: int = 0
    last_error: str | None = None
    reprocess_existing: bool = False
    target_video_ids: list[int] = Field(default_factory=list)
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    estimated_remaining_seconds: float | None = None
    videos: list[PipelineRunVideoState] = Field(default_factory=list)
    logs: list[PipelineRunLogEntry] = Field(default_factory=list)


class PipelineRunPage(BaseModel):
    """Paginated list of pipeline runs."""

    items: list[PipelineRunState]
    total: int
    page: int
    page_size: int
    total_pages: int
