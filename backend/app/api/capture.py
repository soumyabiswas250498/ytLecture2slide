"""Authenticated Chrome capture orchestration API."""

import hashlib
import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Annotated
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from app.domain.capture import (
    AdminSessionLoginRequest,
    AdminSessionStatusResponse,
    CaptureError,
    CaptureFrame,
    CaptureInstructionsResponse,
    CaptureJob,
    CreateCaptureJobsRequest,
    CreateCaptureJobsResponse,
    CreatePairingRequest,
    CreatePairingResponse,
    ExtensionInstallationView,
    ExtensionsOverviewResponse,
    JobControlRequest,
    PairingRequestView,
    PollPairingRequest,
    PollPairingResponse,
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
        self._last_sweep = time.monotonic()

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self._window
        while bucket and bucket[0] < cutoff:
            bucket.popleft()

    def check_and_record_request(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            if now - self._last_sweep >= self._window:
                for buckets in (self._requests, self._failures):
                    for key in list(buckets):
                        self._prune(buckets[key], now)
                        if not buckets[key]:
                            del buckets[key]
                self._last_sweep = now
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


ADMIN_SESSION_COOKIE = "ytl2s_admin_session"


class _AdminSessionStore:
    """In-memory server-side store for authenticated dashboard admin sessions."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, float] = {}

    @staticmethod
    def _hash(session_id: str) -> str:
        return hashlib.sha256(session_id.encode()).hexdigest()

    def create(self, ttl_seconds: int) -> str:
        session_id = secrets.token_urlsafe(32)
        expires_at = time.time() + ttl_seconds
        with self._lock:
            self._sessions = {
                key: expiry for key, expiry in self._sessions.items() if expiry > time.time()
            }
            self._sessions[self._hash(session_id)] = expires_at
        return session_id

    def is_valid(self, session_id: str | None) -> bool:
        if not session_id:
            return False
        now = time.time()
        key = self._hash(session_id)
        with self._lock:
            expires_at = self._sessions.get(key)
            if expires_at is None:
                return False
            if now > expires_at:
                self._sessions.pop(key, None)
                return False
            return True

    def revoke(self, session_id: str | None) -> None:
        if not session_id:
            return
        with self._lock:
            self._sessions.pop(self._hash(session_id), None)


def _get_admin_sessions(request: Request) -> _AdminSessionStore:
    store: _AdminSessionStore | None = getattr(request.app.state, "admin_sessions", None)
    if store is None:
        store = _AdminSessionStore()
        request.app.state.admin_sessions = store
    return store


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


def _get_pairing_poll_limiter(request: Request) -> _PairingRateLimiter:
    limiter: _PairingRateLimiter | None = getattr(request.app.state, "pairing_poll_limiter", None)
    if limiter is None:
        # Four installations polling every two seconds need up to 120 calls/minute.
        # Secret failures retain the stricter five-failure lockout.
        limiter = _PairingRateLimiter(max_requests=180)
        request.app.state.pairing_poll_limiter = limiter
    return limiter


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


def _check_admin_origin_and_https(request: Request, capture: Service) -> None:
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise CaptureError("Cross-site administrative request rejected", 403)
    if (
        request.method not in {"GET", "HEAD", "OPTIONS"}
        and request.cookies.get(ADMIN_SESSION_COOKIE)
        and not request.headers.get("authorization")
        and request.headers.get("x-csrf-protection") != "1"
    ):
        raise CaptureError("CSRF protection header required", 403)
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


def _is_authenticated_admin(request: Request, capture: Service, credential: Credential) -> bool:
    admin_token = capture.settings.capture_admin_token
    if (
        credential is not None
        and admin_token is not None
        and secrets.compare_digest(
            credential.credentials.encode(), admin_token.get_secret_value().encode()
        )
    ):
        return True
    session_id = request.cookies.get(ADMIN_SESSION_COOKIE)
    return _get_admin_sessions(request).is_valid(session_id)


def require_admin(request: Request, capture: Service, credential: Credential) -> None:
    _check_admin_origin_and_https(request, capture)
    if not _is_authenticated_admin(request, capture, credential):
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


@router.post("/pairing/requests", response_model=CreatePairingResponse)
def create_pairing_request(
    payload: CreatePairingRequest,
    request: Request,
    capture: Service,
) -> CreatePairingResponse:
    client_key = request.client.host if request.client else "unknown"
    _get_pairing_limiter(request).check_and_record_request(client_key)
    return capture.create_pairing_request(payload)


@router.post("/pairing/requests/{request_id}/poll", response_model=PollPairingResponse)
def poll_pairing_request(
    request_id: str,
    payload: PollPairingRequest,
    request: Request,
    capture: Service,
) -> PollPairingResponse:
    client_key = request.client.host if request.client else "unknown"
    limiter = _get_pairing_poll_limiter(request)
    limiter.check_and_record_request(client_key)
    try:
        return capture.poll_pairing_request(request_id, payload)
    except CaptureError as exc:
        if exc.status_code == 401:
            limiter.record_failure(client_key)
        raise


# --- Dashboard Administrator Session & Extension Management ---


@router.get("/admin/session", response_model=AdminSessionStatusResponse)
def get_admin_session(
    request: Request, capture: Service, credential: Credential
) -> AdminSessionStatusResponse:
    _check_admin_origin_and_https(request, capture)
    return AdminSessionStatusResponse(
        authenticated=_is_authenticated_admin(request, capture, credential)
    )


@router.post("/admin/session", response_model=AdminSessionStatusResponse)
def create_admin_session(
    payload: AdminSessionLoginRequest,
    request: Request,
    response: Response,
    capture: Service,
) -> AdminSessionStatusResponse:
    _check_admin_origin_and_https(request, capture)
    client_key = request.client.host if request.client else "unknown"
    limiter = _get_pairing_limiter(request)
    limiter.check_and_record_request(client_key)

    admin_token = capture.settings.capture_admin_token
    if admin_token is None or not secrets.compare_digest(
        payload.token.encode(), admin_token.get_secret_value().encode()
    ):
        limiter.record_failure(client_key)
        raise CaptureError("Invalid administrator credential", 401)

    ttl = capture.settings.capture_admin_session_ttl_seconds
    session_id = _get_admin_sessions(request).create(ttl)
    host_header = request.headers.get("host")
    secure_cookie = capture.settings.app_env == "production" and not _is_loopback_host(host_header)
    response.set_cookie(
        key=ADMIN_SESSION_COOKIE,
        value=session_id,
        max_age=ttl,
        httponly=True,
        samesite="lax",
        secure=secure_cookie,
        path="/api/v1",
    )
    return AdminSessionStatusResponse(authenticated=True)


@router.delete("/admin/session", response_model=AdminSessionStatusResponse)
def delete_admin_session(
    request: Request, response: Response, capture: Service
) -> AdminSessionStatusResponse:
    _check_admin_origin_and_https(request, capture)
    _get_admin_sessions(request).revoke(request.cookies.get(ADMIN_SESSION_COOKIE))
    response.delete_cookie(key=ADMIN_SESSION_COOKIE, path="/api/v1")
    return AdminSessionStatusResponse(authenticated=False)


@router.get("/admin/extensions", response_model=ExtensionsOverviewResponse)
def list_extensions(capture: Service, _admin: Admin) -> ExtensionsOverviewResponse:
    return capture.list_extensions_overview()


@router.post(
    "/admin/pairing/requests/{request_id}/approve",
    response_model=PairingRequestView,
)
def approve_pairing_request(request_id: str, capture: Service, _admin: Admin) -> PairingRequestView:
    return capture.approve_pairing_request(request_id)


@router.post(
    "/admin/pairing/requests/{request_id}/reject",
    response_model=PairingRequestView,
)
def reject_pairing_request(request_id: str, capture: Service, _admin: Admin) -> PairingRequestView:
    return capture.reject_pairing_request(request_id)


@router.post(
    "/admin/extensions/{installation_id}/revoke",
    response_model=ExtensionInstallationView,
)
def revoke_extension(
    installation_id: UUID, capture: Service, _admin: Admin
) -> ExtensionInstallationView:
    return capture.revoke_installation(str(installation_id))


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
def download_job_pdf(
    job_id: UUID, capture: Service, _admin: Admin, preview: bool = False
) -> FileResponse:
    return FileResponse(
        capture.pdf_path(None, str(job_id)),
        media_type="application/pdf",
        filename=f"capture-{job_id}.pdf",
        content_disposition_type="inline" if preview else "attachment",
        headers={"Cache-Control": "private, no-cache"},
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
