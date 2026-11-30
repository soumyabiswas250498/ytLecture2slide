"""Validated dashboard projections over stream jobs."""

from pydantic import Field

from app.domain.capture import BulkJobSkipItem, CaptureInput, WorkerState
from app.domain.stream import StreamJob


class DashboardJob(StreamJob):
    waiting_reason: str | None = None
    active_error: str | None = None
    is_excluded: bool = False
    elapsed_seconds: float = 0
    retry_remaining_seconds: float | None = None
    can_retry: bool = True


class JobPage(CaptureInput):
    items: list[DashboardJob]
    total: int
    page: int
    total_pages: int


class Overview(CaptureInput):
    workers: list[WorkerState]
    assignments: list[StreamJob]
    processing_capacity: int
    active_processing: list[StreamJob]
    pending_uploaded: int
    acquisition_capacity: int
    running: bool


class QueueResult(CaptureInput):
    created: list[StreamJob] = Field(default_factory=list)
    skipped: list[BulkJobSkipItem] = Field(default_factory=list)
