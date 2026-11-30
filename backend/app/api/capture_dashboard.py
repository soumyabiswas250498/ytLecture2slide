"""Dashboard additions reuse capture authentication and orchestration."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.api.capture import Service
from app.core.security import Admin
from app.domain.capture_dashboard import (
    CaptureDashboardSettings,
    CaptureDashboardStats,
    CaptureJobPage,
    ScreenshotPage,
)
from app.repositories.capture_dashboard import CaptureDashboardRepository
from app.services.capture_storage import CaptureStorageService, RetentionPolicy, StorageSummary

router = APIRouter(prefix="/api/v1/capture", tags=["Capture dashboard"])


@router.get("/dashboard", response_model=CaptureDashboardStats)
def dashboard(capture: Service, _admin: Admin) -> CaptureDashboardStats:
    capture.reconcile_worker_leases()
    return CaptureDashboardRepository(capture.repository.sessions).stats(
        capacity=capture.settings.capture_concurrent_limit,
        timeout=capture.settings.capture_lease_timeout_seconds,
    )


@router.get("/dashboard/jobs", response_model=CaptureJobPage)
def dashboard_jobs(
    capture: Service,
    _admin: Admin,
    search: str = Query(default="", max_length=200),
    status: str = Query(
        default="",
        pattern=(
            "^(|active|queued|assigned|capturing|retrying|paused|awaiting_user_action|"
            "generating_pdf|completed|failed|cancelled)$"
        ),
    ),
    video_ids: Annotated[list[int] | None, Query(max_length=100)] = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    oldest_first: bool = False,
) -> CaptureJobPage:
    capture.reconcile_worker_leases()
    return CaptureDashboardRepository(capture.repository.sessions).jobs(
        search=search,
        status=status,
        video_ids=video_ids,
        page=page,
        page_size=page_size,
        oldest_first=oldest_first,
    )


@router.get("/jobs/{job_id}/screenshots")
def screenshots(
    job_id: UUID,
    capture: Service,
    _admin: Admin,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
) -> ScreenshotPage:
    return capture.screenshot_page(str(job_id), page, page_size)


@router.get("/jobs/{job_id}/screenshots/{timestamp}")
def screenshot(job_id: UUID, timestamp: int, capture: Service, _admin: Admin) -> Response:
    return Response(
        capture.screenshot_bytes(str(job_id), timestamp),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, no-cache"},
    )


@router.delete("/jobs/{job_id}/pdf")
def delete_capture_pdf(job_id: UUID, capture: Service, _admin: Admin) -> dict[str, bool]:
    capture.delete_pdf(str(job_id))
    return {"deleted": True}


@router.get("/admin/settings", response_model=CaptureDashboardSettings)
def get_settings(capture: Service, _admin: Admin) -> CaptureDashboardSettings:
    return capture.dashboard_settings()


@router.put("/admin/settings", response_model=CaptureDashboardSettings)
def save_settings(
    payload: CaptureDashboardSettings, capture: Service, _admin: Admin
) -> CaptureDashboardSettings:
    return capture.save_dashboard_settings(payload)


@router.get("/admin/storage", response_model=StorageSummary)
def storage(capture: Service, _admin: Admin) -> StorageSummary:
    return CaptureStorageService(capture).inspect()


@router.put("/admin/storage/policy", response_model=RetentionPolicy)
def storage_policy(payload: RetentionPolicy, capture: Service, _admin: Admin) -> RetentionPolicy:
    return CaptureStorageService(capture).save_policy(payload)


@router.post("/admin/storage/cleanup", response_model=StorageSummary)
def cleanup_storage(capture: Service, _admin: Admin, dry_run: bool = True) -> StorageSummary:
    return CaptureStorageService(capture).inspect(dry_run=dry_run)
