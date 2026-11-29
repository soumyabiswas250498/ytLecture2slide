"""Authenticated Chrome capture orchestration API."""

import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Annotated
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from app.domain.capture import (
    CaptureError,
    CaptureFrame,
    CaptureInstructionsResponse,
    CaptureJob,
    CreateCaptureJobsRequest,
    CreateCaptureJobsResponse,
    JobControlRequest,
    Registration,
    ReportFailureRequest,
    RetryFramesRequest,
    WorkerClaimRequest,
    WorkerClaimResponse,
    WorkerHeartbeatRequest,
    WorkerRegistrationRequest,
    WorkerRegistrationResponse,
    WorkerState,
)
from app.services.capture import CaptureService

router = APIRouter(prefix="/api/v1/capture", tags=["Chrome capture"])
bearer = HTTPBearer(auto_error=False)
Credential = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


class _PairingRateLimiter:
    """In-memory sliding-window limiter for pairing and registration requests."""

    def __init__(
        self,
        *,
        window_seconds: float = 60.0,
        max_requests: int = 10,
        max_failures: int = 5,
    ) -> None:
        self._window = window_seconds
        self._max_requests = max_requests
        self._max_failures = max_failures
        self._lock = threading.Lock()
        self._requests: dict[str, deque[float]] = defaultdict(deque)
        self._failures: dict[str, deque[float]] = defaultdict(deque)

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self._window
        while bucket and bucket[0] < cutoff:
            bucket.popleft()

    def check_and_record_request(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            failures = self._failures[client_key]
            self._prune(failures, now)
            if len(failures) >= self._max_failures:
                raise CaptureError("Too many failed pairing attempts; try again later", 429)
            requests = self._requests[client_key]
            self._prune(requests, now)
            if len(requests) >= self._max_requests:
                raise CaptureError("Too many registration requests; try again later", 429)
            requests.append(now)

    def record_failure(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            failures = self._failures[client_key]
            self._prune(failures, now)
            failures.append(now)


def _get_pairing_limiter(request: Request) -> _PairingRateLimiter:
    limiter: _PairingRateLimiter | None = getattr(request.app.state, "pairing_limiter", None)
    if limiter is None:
        limiter = _PairingRateLimiter()
        request.app.state.pairing_limiter = limiter
    return limiter


def service(request: Request) -> CaptureService:
    if not request.app.state.settings.capture_enabled:
        raise CaptureError("Chrome capture is disabled", 404)
    result: CaptureService = request.app.state.capture_service
    return result


Service = Annotated[CaptureService, Depends(service)]


def owner(capture: Service, credential: Credential) -> str:
    if credential is None:
        raise CaptureError("Extension credential required", 401)
    return capture.authenticate(credential.credentials)


Owner = Annotated[str, Depends(owner)]


def _is_loopback_host(host: str | None) -> bool:
    if not host:
        return False
    hostname = host.split(":")[0].strip("[]").lower()
    return hostname in {"localhost", "127.0.0.1", "::1", "testserver"}


def _extract_origin(header_value: str) -> str | None:
    parsed = urlsplit(header_value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}"


def require_admin(request: Request, capture: Service, credential: Credential) -> None:
    settings = capture.settings
    if settings.app_env == "production":
        host_header = request.headers.get("host")
        if request.url.scheme == "http" and not _is_loopback_host(host_header):
            raise CaptureError("HTTPS is required for remote administrative access", 403)

    origin_header = request.headers.get("origin") or request.headers.get("referer")
    if origin_header:
        origin = _extract_origin(origin_header)
        host_header = request.headers.get("host")
        same_origin = f"{request.url.scheme}://{host_header}" if host_header else None
        if origin is None or (origin not in settings.cors_origins and origin != same_origin):
            raise CaptureError("Cross-origin administrative request rejected", 403)

    admin_token = settings.capture_admin_token
    if (
        credential is None
        or admin_token is None
        or not secrets.compare_digest(
            credential.credentials.encode(), admin_token.get_secret_value().encode()
        )
    ):
        raise CaptureError("Administrator credential required", 401)


Admin = Annotated[None, Depends(require_admin)]


async def _read_jpeg_body(request: Request, max_bytes: int) -> bytes:
    if request.headers.get("content-type", "").split(";")[0] != "image/jpeg":
        raise CaptureError("Content-Type must be image/jpeg", 415)
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > max_bytes:
            raise CaptureError("Screenshot exceeds configured upload limit", 413)
        data.extend(chunk)
    return bytes(data)


@router.get("/health")
def orchestration_health(capture: Service) -> dict[str, object]:
    return {
        "status": "ready",
        "interval_seconds": capture.settings.capture_interval_seconds,
        "heartbeat_interval_seconds": capture.settings.capture_heartbeat_interval_seconds,
        "lease_timeout_seconds": capture.settings.capture_lease_timeout_seconds,
        "concurrent_limit": capture.settings.capture_concurrent_limit,
        "max_workers": capture.settings.capture_max_workers,
    }


@router.post("/register")
def register(
    payload: Registration,
    request: Request,
    capture: Service,
    credential: Credential,
) -> dict[str, str]:
    client_key = request.client.host if request.client else "unknown"
    limiter = _get_pairing_limiter(request)
    limiter.check_and_record_request(client_key)
    key = capture.settings.capture_pairing_key
    if (
        credential is None
        or key is None
        or not secrets.compare_digest(
            credential.credentials.encode(), key.get_secret_value().encode()
        )
    ):
        limiter.record_failure(client_key)
        raise CaptureError("Invalid pairing key", 401)
    return {"token": capture.register(str(payload.installation_id))}


# --- Authenticated Management Endpoints (Admin Token Required) ---


@router.post("/jobs", response_model=CreateCaptureJobsResponse)
def create_jobs(
    payload: CreateCaptureJobsRequest, capture: Service, _admin: Admin
) -> CreateCaptureJobsResponse:
    return capture.create_jobs(payload)


@router.get("/jobs", response_model=list[CaptureJob])
def list_jobs(capture: Service, _admin: Admin, status: str | None = None) -> list[CaptureJob]:
    return capture.jobs(None, status=status)


@router.get("/jobs/{job_id}", response_model=CaptureJob)
def get_job(job_id: UUID, capture: Service, _admin: Admin) -> CaptureJob:
    return capture.get(None, str(job_id))


@router.post("/jobs/{job_id}/pause", response_model=CaptureJob)
def pause_job(
    job_id: UUID,
    capture: Service,
    _admin: Admin,
    payload: JobControlRequest | None = None,
) -> CaptureJob:
    return capture.pause_job(str(job_id), message=payload.message if payload else None)


@router.post("/jobs/{job_id}/resume", response_model=CaptureJob)
def resume_job(
    job_id: UUID,
    capture: Service,
    _admin: Admin,
    payload: JobControlRequest | None = None,
) -> CaptureJob:
    return capture.resume_job(
        str(job_id),
        access_confirmed=payload.access_confirmed if payload else False,
        message=payload.message if payload else None,
    )


@router.post("/jobs/{job_id}/cancel", response_model=CaptureJob)
def cancel_job(
    job_id: UUID,
    capture: Service,
    _admin: Admin,
    payload: JobControlRequest | None = None,
) -> CaptureJob:
    return capture.cancel_job(str(job_id), message=payload.message if payload else None)


@router.post("/jobs/{job_id}/retry-frames", response_model=CaptureJob)
def retry_frames(
    job_id: UUID,
    capture: Service,
    _admin: Admin,
    payload: RetryFramesRequest | None = None,
) -> CaptureJob:
    return capture.retry_frames(str(job_id), timestamps=payload.timestamps if payload else None)


@router.post("/jobs/{job_id}/pdf", response_model=CaptureJob)
def generate_job_pdf(job_id: UUID, capture: Service, _admin: Admin) -> CaptureJob:
    return capture.generate_pdf(None, str(job_id))


@router.get("/jobs/{job_id}/pdf")
def download_job_pdf(job_id: UUID, capture: Service, _admin: Admin) -> FileResponse:
    return FileResponse(
        capture.pdf_path(None, str(job_id)),
        media_type="application/pdf",
        filename=f"capture-{job_id}.pdf",
    )


@router.get("/jobs/{job_id}/metrics")
def job_metrics(job_id: UUID, capture: Service, _admin: Admin) -> dict[str, object]:
    return capture.metrics(None, str(job_id))


@router.get("/admin/workers", response_model=list[WorkerState])
def monitor_workers(capture: Service, _admin: Admin) -> list[WorkerState]:
    return capture.list_workers(None)


# --- Worker Endpoints (Installation Bearer Token Required) ---


@router.post("/workers/register", response_model=WorkerRegistrationResponse)
def register_worker(
    payload: WorkerRegistrationRequest, capture: Service, identity: Owner
) -> WorkerRegistrationResponse:
    return capture.register_worker(identity, payload.worker_id)


@router.get("/workers", response_model=list[WorkerState])
def list_workers(capture: Service, identity: Owner) -> list[WorkerState]:
    return capture.list_workers(identity)


@router.post("/workers/{worker_id}/claim", response_model=WorkerClaimResponse)
def claim_job(
    worker_id: str,
    capture: Service,
    identity: Owner,
    payload: WorkerClaimRequest | None = None,
) -> WorkerClaimResponse:
    return capture.claim_job(
        identity,
        worker_id,
        reported_duration=payload.reported_duration if payload else None,
    )


@router.post("/workers/{worker_id}/heartbeat", response_model=WorkerState)
def worker_heartbeat(
    worker_id: str,
    payload: WorkerHeartbeatRequest,
    capture: Service,
    identity: Owner,
) -> WorkerState:
    return capture.heartbeat(identity, worker_id, payload)


@router.get(
    "/workers/{worker_id}/jobs/{job_id}/instructions",
    response_model=CaptureInstructionsResponse,
)
def worker_instructions(
    worker_id: str,
    job_id: UUID,
    capture: Service,
    identity: Owner,
    assignment_generation: Annotated[int, Query(ge=1)],
) -> CaptureInstructionsResponse:
    return capture.get_instructions(identity, worker_id, str(job_id), assignment_generation)


@router.put("/workers/{worker_id}/jobs/{job_id}/screenshots", response_model=CaptureFrame)
async def worker_upload_screenshot(
    worker_id: str,
    job_id: UUID,
    request: Request,
    capture: Service,
    identity: Owner,
    metadata: Annotated[CaptureFrame, Query()],
    assignment_generation: Annotated[int, Query(ge=1)],
) -> CaptureFrame:
    metadata.worker_id = worker_id
    metadata.assignment_generation = assignment_generation
    data = await _read_jpeg_body(request, capture.settings.capture_max_upload_bytes)
    return await run_in_threadpool(capture.upload, identity, str(job_id), metadata, data)


@router.post("/workers/{worker_id}/jobs/{job_id}/failures", response_model=CaptureJob)
def worker_report_failure(
    worker_id: str,
    job_id: UUID,
    payload: ReportFailureRequest,
    capture: Service,
    identity: Owner,
) -> CaptureJob:
    payload.worker_id = worker_id
    return capture.report_failure(identity, str(job_id), payload)


@router.post("/workers/{worker_id}/jobs/{job_id}/complete", response_model=CaptureJob)
def worker_complete_job(
    worker_id: str,
    job_id: UUID,
    capture: Service,
    identity: Owner,
    assignment_generation: Annotated[int, Query(ge=1)],
) -> CaptureJob:
    return capture.complete(
        identity,
        str(job_id),
        worker_id=worker_id,
        assignment_generation=assignment_generation,
        auto_generate_pdf=True,
    )
