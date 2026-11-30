"""Validated dashboard contracts for capture management."""

from pydantic import Field

from app.domain.capture import CaptureFrame, CaptureInput, CaptureJob


class CaptureJobPage(CaptureInput):
    items: list[CaptureJob]
    total: int
    page: int
    page_size: int
    total_pages: int


class CaptureDashboardStats(CaptureInput):
    discovered: int
    eligible_unprocessed: int
    queued: int
    active: int
    completed: int
    attention: int
    pdfs: int
    connected_extensions: int
    active_workers: int
    capacity: int


class CaptureDashboardSettings(CaptureInput):
    concurrent_videos: int = Field(ge=1, le=4)
    interval_seconds: int = Field(ge=1, le=3600)
    processing_jobs: int = Field(default=1, ge=1, le=4)
    processing_max: int = Field(default=4, ge=1, le=4)
    acquisition_max: int = Field(default=4, ge=1, le=4)


class ScreenshotItem(CaptureInput):
    timestamp: int
    frame: CaptureFrame | None


class ScreenshotPage(CaptureInput):
    items: list[ScreenshotItem]
    total: int
    page: int
    page_size: int
