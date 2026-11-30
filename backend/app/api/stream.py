"""REST polling contracts for stream workers; reuses capture authentication/CSRF."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from starlette.requests import ClientDisconnect

from app.api.capture import Owner, Service
from app.core.security import Admin
from app.domain.capture import CaptureError, CreateCaptureJobsRequest
from app.domain.stream import (
    StreamAction,
    StreamControl,
    StreamCreate,
    StreamInstructions,
    StreamJob,
    StreamQueueControl,
    StreamReport,
)
from app.domain.stream_dashboard import JobPage, Overview, QueueResult
from app.domain.stream_history import Availability, EventPage
from app.services.stream import StreamService
from app.services.stream_dashboard import StreamDashboard
from app.services.stream_upload import MediaReceipt, StreamUploadService, UploadMetadata

router = APIRouter(prefix="/api/v1/stream", tags=["Stream orchestration"])


def service(request: Request, _capture: Service) -> StreamService:
    result: StreamService = request.app.state.stream_service
    return result


Controller = Annotated[StreamService, Depends(service)]


@router.post("/jobs")
def create(request: StreamCreate, controller: Controller, _admin: Admin) -> StreamJob:
    return controller.create(request)


@router.get("/jobs")
def jobs(
    controller: Controller,
    _admin: Admin,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
) -> list[StreamJob]:
    return controller.jobs(offset, limit)


@router.get("/jobs/{job_id}")
def get(job_id: UUID, controller: Controller, _admin: Admin) -> StreamJob:
    return controller.get(str(job_id))


@router.post("/jobs/{job_id}/{action}")
def control(job_id: UUID, action: StreamAction, controller: Controller, _admin: Admin) -> StreamJob:
    return controller.control([str(job_id)], action)[0]


@router.post("/controls")
def bulk(request: StreamControl, controller: Controller, _admin: Admin) -> list[StreamJob]:
    return controller.control([str(job_id) for job_id in request.job_ids], request.action)


@router.get("/queue")
def queue(controller: Controller, _admin: Admin) -> dict[str, bool]:
    return {"running": controller.queue()}


@router.put("/queue")
def set_queue(
    request: StreamQueueControl, controller: Controller, _admin: Admin
) -> dict[str, bool]:
    return {"running": controller.queue(request.running)}


@router.post("/workers/{worker_id}/claim")
def claim(worker_id: str, controller: Controller, installation: Owner) -> StreamInstructions:
    return controller.claim(installation, worker_id)


@router.get("/workers/{worker_id}/jobs/{job_id}/instructions")
def instructions(
    worker_id: str,
    job_id: UUID,
    controller: Controller,
    installation: Owner,
    assignment_generation: int = Query(ge=1),
) -> StreamInstructions:
    return controller.poll(installation, worker_id, str(job_id), assignment_generation)


@router.post("/workers/{worker_id}/jobs/{job_id}/reports")
def report(
    worker_id: str, job_id: UUID, request: StreamReport, controller: Controller, installation: Owner
) -> StreamInstructions:
    return controller.report(installation, worker_id, str(job_id), request)


@router.put("/workers/{worker_id}/jobs/{job_id}/media")
async def upload(
    worker_id: str,
    job_id: UUID,
    request: Request,
    installation: Owner,
    metadata: Annotated[UploadMetadata, Query()],
) -> StreamJob:
    transfer: StreamUploadService = request.app.state.stream_upload_service
    try:
        return await transfer.receive(
            installation, worker_id, str(job_id), metadata, request.stream()
        )
    except ClientDisconnect as exc:
        raise CaptureError("Upload interrupted: client disconnected", 408) from exc


@router.get("/jobs/{job_id}/media")
def receipt(job_id: UUID, request: Request, _admin: Admin) -> MediaReceipt:
    transfer: StreamUploadService = request.app.state.stream_upload_service
    return transfer.receipt(str(job_id))


@router.post("/dashboard/queue")
def queue_videos(
    payload: CreateCaptureJobsRequest, controller: Controller, capture: Service, _admin: Admin
) -> QueueResult:
    return StreamDashboard(controller, capture).queue(payload)


@router.get("/dashboard/jobs")
def dashboard_jobs(
    controller: Controller,
    capture: Service,
    _admin: Admin,
    search: str = Query(default="", max_length=200),
    status: str = Query(default="", max_length=40),
    video_ids: Annotated[list[int] | None, Query(max_length=100)] = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    oldest_first: bool = False,
) -> JobPage:
    return StreamDashboard(controller, capture).jobs(
        search, status, video_ids, page, page_size, oldest_first
    )


@router.get("/dashboard/overview")
def overview(controller: Controller, capture: Service, _admin: Admin) -> Overview:
    return StreamDashboard(controller, capture).overview()


@router.get("/jobs/{job_id}/logs")
def execution_logs(
    job_id: UUID,
    controller: Controller,
    _admin: Admin,
    after: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
) -> EventPage:
    return controller.repository.events(str(job_id), after, limit)


@router.put("/availability")
def availability(
    payload: Availability, controller: Controller, installation: Owner
) -> dict[str, bool]:
    controller.availability(installation, payload)
    return {"ok": True}
