"""Authenticated, opt-in Chrome capture API; pairing and capture contracts are preserved."""

import secrets
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from app.domain.capture import (
    CAPTURE_INTERVAL,
    CaptureError,
    CaptureFrame,
    CaptureJob,
    CaptureRequest,
    CaptureUpdate,
    Registration,
)
from app.services.capture import CaptureService

router = APIRouter(prefix="/api/v1/capture-poc", tags=["Chrome capture POC"])
bearer = HTTPBearer(auto_error=False)
Credential = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


def service(request: Request) -> CaptureService:
    if not request.app.state.settings.capture_enabled:
        raise CaptureError("Chrome capture POC is disabled", 404)
    result: CaptureService = request.app.state.capture_service
    return result


Service = Annotated[CaptureService, Depends(service)]


def owner(capture: Service, credential: Credential) -> str:
    if credential is None:
        raise CaptureError("Extension credential required", 401)
    return capture.authenticate(credential.credentials)


Owner = Annotated[str, Depends(owner)]


@router.post("/register")
def register(payload: Registration, capture: Service, credential: Credential) -> dict[str, str]:
    key = capture.settings.capture_pairing_key
    if (
        credential is None
        or key is None
        or not secrets.compare_digest(
            credential.credentials.encode(), key.get_secret_value().encode()
        )
    ):
        raise CaptureError("Invalid pairing key", 401)
    return {"token": capture.register(str(payload.installation_id))}


@router.get("/health")
def health(capture: Service, identity: Owner) -> dict[str, object]:
    return {
        "status": "connected",
        "installation_id": identity,
        "interval_seconds": CAPTURE_INTERVAL,
    }


@router.get("/jobs", response_model=list[CaptureJob])
def jobs(capture: Service, identity: Owner) -> list[CaptureJob]:
    return capture.jobs(identity)


@router.post("/jobs", response_model=CaptureJob)
def create(payload: CaptureRequest, capture: Service, identity: Owner) -> CaptureJob:
    return capture.create(identity, payload)


@router.get("/jobs/{job_id}", response_model=CaptureJob)
def get(job_id: UUID, capture: Service, identity: Owner) -> CaptureJob:
    return capture.get(identity, str(job_id))


@router.patch("/jobs/{job_id}", response_model=CaptureJob)
def update(job_id: UUID, payload: CaptureUpdate, capture: Service, identity: Owner) -> CaptureJob:
    return capture.update(identity, str(job_id), payload)


@router.put("/jobs/{job_id}/screenshots", response_model=CaptureFrame)
async def screenshot(
    job_id: UUID,
    request: Request,
    capture: Service,
    identity: Owner,
    metadata: Annotated[CaptureFrame, Query()],
) -> CaptureFrame:
    # Check ownership before reading even a bounded request body.
    await run_in_threadpool(capture.get, identity, str(job_id))
    if request.headers.get("content-type", "").split(";")[0] != "image/jpeg":
        raise CaptureError("Content-Type must be image/jpeg", 415)
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > capture.settings.capture_max_upload_bytes:
            raise CaptureError("Screenshot exceeds configured upload limit", 413)
        data.extend(chunk)
    return await run_in_threadpool(capture.upload, identity, str(job_id), metadata, bytes(data))


@router.post("/jobs/{job_id}/complete", response_model=CaptureJob)
def complete(job_id: UUID, capture: Service, identity: Owner) -> CaptureJob:
    return capture.complete(identity, str(job_id))


@router.post("/jobs/{job_id}/pdf", response_model=CaptureJob)
def generate_pdf(job_id: UUID, capture: Service, identity: Owner) -> CaptureJob:
    return capture.generate_pdf(identity, str(job_id))


@router.get("/jobs/{job_id}/pdf")
def download_pdf(job_id: UUID, capture: Service, identity: Owner) -> FileResponse:
    return FileResponse(
        capture.pdf_path(identity, str(job_id)),
        media_type="application/pdf",
        filename=f"capture-{job_id}.pdf",
    )


@router.get("/jobs/{job_id}/metrics")
def metrics(job_id: UUID, capture: Service, identity: Owner) -> dict[str, object]:
    return capture.metrics(identity, str(job_id))
