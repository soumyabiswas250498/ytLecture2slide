"""Shared extension pairing/workers and protected historical artifacts."""

import secrets
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import FileResponse

from app.core.security import (
    ADMIN_SESSION_COOKIE,
    Admin,
    Credential,
    _check_admin_origin_and_https,
    _get_admin_sessions,
    _get_login_limiter,
    _get_pairing_limiter,
    _get_pairing_poll_limiter,
    _is_authenticated_admin,
)
from app.domain.capture import (
    AdminSessionLoginRequest,
    AdminSessionStatusResponse,
    CaptureError,
    CaptureJob,
    CreatePairingRequest,
    CreatePairingResponse,
    ExtensionInstallationView,
    ExtensionsOverviewResponse,
    JobControlRequest,
    PairingRequestView,
    PollPairingRequest,
    PollPairingResponse,
    WorkerHeartbeatRequest,
    WorkerRegistrationRequest,
    WorkerRegistrationResponse,
    WorkerState,
)
from app.services.capture import CaptureService

router = APIRouter(prefix="/api/v1/capture", tags=["Chrome capture"])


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
def get_admin_session(request: Request, credential: Credential) -> AdminSessionStatusResponse:
    _check_admin_origin_and_https(request)
    return AdminSessionStatusResponse(authenticated=_is_authenticated_admin(request, credential))


@router.post("/admin/session", response_model=AdminSessionStatusResponse)
def create_admin_session(
    payload: AdminSessionLoginRequest,
    request: Request,
    response: Response,
) -> AdminSessionStatusResponse:
    _check_admin_origin_and_https(request)
    client_key = request.client.host if request.client else "unknown"
    limiter = _get_login_limiter(request)
    limiter.check_and_record_request(client_key)

    admin_token = request.app.state.settings.capture_admin_token
    if admin_token is None or not secrets.compare_digest(
        payload.token.encode(), admin_token.get_secret_value().encode()
    ):
        limiter.record_failure(client_key)
        raise CaptureError("Invalid administrator credential", 401)

    ttl = request.app.state.settings.capture_admin_session_ttl_seconds
    store = _get_admin_sessions(request)
    store.revoke(request.cookies.get(ADMIN_SESSION_COOKIE))
    session_id = store.create(ttl)
    secure_cookie = request.url.scheme == "https"
    response.set_cookie(
        key=ADMIN_SESSION_COOKIE,
        value=session_id,
        max_age=ttl,
        httponly=True,
        samesite="strict",
        secure=secure_cookie,
        path="/api/v1",
    )
    return AdminSessionStatusResponse(authenticated=True)


@router.delete("/admin/session", response_model=AdminSessionStatusResponse)
def delete_admin_session(request: Request, response: Response) -> AdminSessionStatusResponse:
    _check_admin_origin_and_https(request)
    _get_admin_sessions(request).revoke(request.cookies.get(ADMIN_SESSION_COOKIE))
    response.delete_cookie(
        key=ADMIN_SESSION_COOKIE,
        path="/api/v1",
        httponly=True,
        samesite="strict",
        secure=request.url.scheme == "https",
    )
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


@router.get("/jobs", response_model=list[CaptureJob])
def list_jobs(capture: Service, _admin: Admin, status: str | None = None) -> list[CaptureJob]:
    return capture.jobs(None, status=status)


@router.get("/jobs/{job_id}", response_model=CaptureJob)
def get_job(job_id: UUID, capture: Service, _admin: Admin) -> CaptureJob:
    return capture.get(None, str(job_id))


@router.post("/jobs/{job_id}/cancel", response_model=CaptureJob)
def cancel_job(
    job_id: UUID,
    capture: Service,
    _admin: Admin,
    payload: JobControlRequest | None = None,
) -> CaptureJob:
    return capture.cancel_job(str(job_id), message=payload.message if payload else None)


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


@router.post("/workers/{worker_id}/heartbeat", response_model=WorkerState)
def worker_heartbeat(
    worker_id: str,
    payload: WorkerHeartbeatRequest,
    capture: Service,
    identity: Owner,
) -> WorkerState:
    return capture.heartbeat(identity, worker_id, payload)
