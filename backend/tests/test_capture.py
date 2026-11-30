"""Capture API regressions: security, upload limits, validation, and legacy removal."""

import hashlib
import time
from collections.abc import Iterator
from uuid import uuid4

import pymupdf
import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import SecretStr, ValidationError

from app.core.config import Settings
from app.domain.capture import CaptureError, CaptureRequest
from app.infrastructure.capture_images import jpeg_dimensions

PREFIX = "/api/v1/capture"
ADMIN_TOKEN = "test-only-admin-token-with-32-characters"
ADMIN_AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}
VIDEO = "KJ0OdCpIcZ4"


@pytest.fixture
def capture_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def register_installation(client: TestClient, installation_id: str | None = None) -> dict[str, str]:
    secret = f"secret-{uuid4()}-{uuid4()}"
    created = client.post(
        f"{PREFIX}/pairing/requests",
        json={"installation_id": installation_id or str(uuid4()), "secret": secret},
    )
    assert created.status_code == 200, created.text
    request_id = created.json()["request_id"]
    approved = client.post(
        f"{PREFIX}/admin/pairing/requests/{request_id}/approve",
        headers=ADMIN_AUTH,
    )
    assert approved.status_code == 200, approved.text
    polled = client.post(
        f"{PREFIX}/pairing/requests/{request_id}/poll",
        json={"secret": secret},
    )
    assert polled.status_code == 200, polled.text
    return {"Authorization": f"Bearer {polled.json()['token']}"}


def register_and_claim(
    client: TestClient, auth: dict[str, str], worker_id: str = "w1", duration: int = 121
) -> tuple[str, int]:
    reg = client.post(f"{PREFIX}/workers/register", json={"worker_id": worker_id}, headers=auth)
    assert reg.status_code == 200, reg.text
    created = client.post(
        f"{PREFIX}/jobs",
        json={
            "videos": [
                {"youtube_video_id": VIDEO, "title": "Authorized lecture", "duration": duration}
            ]
        },
        headers=ADMIN_AUTH,
    )
    assert created.status_code == 200, created.text
    claim = client.post(f"{PREFIX}/workers/{worker_id}/claim", headers=auth)
    assert claim.status_code == 200, claim.text
    data = claim.json()
    assert data["assigned"] is True
    return str(data["job"]["id"]), int(data["assignment_generation"])


def jpeg() -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 1280, 720), False)
    pixmap.set_rect(pixmap.irect, (30, 60, 90))
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


def upload(
    client: TestClient,
    auth: dict[str, str],
    worker_id: str,
    job_id: str,
    generation: int,
    **overrides: str | int | float,
) -> Response:
    params: dict[str, str | int | float] = {
        "timestamp": 0,
        "actual_time": overrides.get("timestamp", 0),
        "width": 1280,
        "height": 720,
        "strategy": "canvas",
        "seek_ms": 100,
        "capture_ms": 25,
        "assignment_generation": generation,
    }
    params.update(overrides)
    return client.put(
        f"{PREFIX}/workers/{worker_id}/jobs/{job_id}/screenshots",
        params=params,
        headers={**auth, "Content-Type": "image/jpeg"},
        content=jpeg(),
    )


def test_disabled_by_default(migrated_client: TestClient) -> None:
    assert migrated_client.get(f"{PREFIX}/health").status_code == 401
    with pytest.raises(ValidationError):
        Settings(_env_file=None, capture_enabled=True)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, capture_admin_token="short")


def test_legacy_poc_and_manual_register_removed(capture_client: TestClient) -> None:
    client = capture_client
    assert client.get("/api/v1/capture-poc/health").status_code == 401
    reg_poc = client.post(
        "/api/v1/capture-poc/register",
        headers=admin_headers(client),
        json={"installation_id": str(uuid4())},
    )
    assert reg_poc.status_code == 404
    assert client.get("/api/v1/capture-poc/jobs", headers=admin_headers(client)).status_code == 404
    assert (
        client.post(
            f"{PREFIX}/register", headers=ADMIN_AUTH, json={"installation_id": str(uuid4())}
        ).status_code
        == 404
    )


def test_registration_auth_and_rotation(capture_client: TestClient) -> None:
    client = capture_client
    inst_id = str(uuid4())
    assert client.get(f"{PREFIX}/workers").status_code == 401
    first_headers = register_installation(client, installation_id=inst_id)
    second_headers = register_installation(client, installation_id=inst_id)
    assert client.get(f"{PREFIX}/workers", headers=first_headers).status_code == 401
    assert client.get(f"{PREFIX}/workers", headers=second_headers).status_code == 200


def test_worker_ownership_and_assignment_generation(capture_client: TestClient) -> None:
    client = capture_client
    auth = register_installation(client)
    other_auth = register_installation(client)
    job_id, gen = register_and_claim(client, auth)

    # Other installation cannot access or upload to this worker/job
    assert (
        client.get(
            f"{PREFIX}/workers/w1/jobs/{job_id}/instructions",
            params={"assignment_generation": gen},
            headers=other_auth,
        ).status_code
        == 409
    )
    assert upload(client, other_auth, "w1", job_id, gen).status_code == 409
    # Wrong assignment generation rejected
    assert upload(client, auth, "w1", job_id, gen + 1).status_code == 409
    # Owner with valid generation succeeds
    assert upload(client, auth, "w1", job_id, gen).status_code == 200


def test_bad_frame_metadata(capture_client: TestClient) -> None:
    client = capture_client
    auth = register_installation(client)
    job_id, gen = register_and_claim(client, auth)
    bad_cases: list[dict[str, str | int | float]] = [
        {"width": 1279},
        {"actual_time": 1.0},
        {"timestamp": 30},
    ]
    for bad in bad_cases:
        assert upload(client, auth, "w1", job_id, gen, **bad).status_code == 422


def test_upload_limits_types_and_conflicts(capture_client: TestClient) -> None:
    client = capture_client
    auth = register_installation(client)
    job_id, gen = register_and_claim(client, auth)
    wrong_type = client.put(
        f"{PREFIX}/workers/w1/jobs/{job_id}/screenshots",
        params={
            "timestamp": 0,
            "actual_time": 0,
            "width": 1280,
            "height": 720,
            "seek_ms": 1,
            "capture_ms": 1,
            "assignment_generation": gen,
        },
        headers={**auth, "Content-Type": "image/png"},
        content=jpeg(),
    )
    assert wrong_type.status_code == 415
    too_big = client.put(
        f"{PREFIX}/workers/w1/jobs/{job_id}/screenshots",
        params={
            "timestamp": 0,
            "actual_time": 0,
            "width": 1280,
            "height": 720,
            "seek_ms": 1,
            "capture_ms": 1,
            "assignment_generation": gen,
        },
        headers={**auth, "Content-Type": "image/jpeg"},
        content=b"\xff\xd8" + b"0" * (8 * 1024 * 1024),
    )
    assert too_big.status_code == 413
    assert upload(client, auth, "w1", job_id, gen).status_code == 200
    other = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 1280, 720), False)
    other.set_rect(other.irect, (200, 100, 50))
    conflict = client.put(
        f"{PREFIX}/workers/w1/jobs/{job_id}/screenshots",
        params={
            "timestamp": 0,
            "actual_time": 0,
            "width": 1280,
            "height": 720,
            "seek_ms": 1,
            "capture_ms": 1,
            "assignment_generation": gen,
        },
        headers={**auth, "Content-Type": "image/jpeg"},
        content=bytes(other.tobytes("jpeg", jpg_quality=85)),
    )
    assert conflict.status_code == 409


def test_header_pixel_limit_and_truncation() -> None:
    huge_header = b"\xff\xd8\xff\xc0\x00\x11\x08\x20\x00\x20\x00\x03\x01\x11\x00\xff\xd9"
    with pytest.raises(CaptureError):
        jpeg_dimensions(huge_header, max_pixels=1280 * 720)
    with pytest.raises(CaptureError):
        jpeg_dimensions(jpeg()[:-10], max_pixels=1280 * 720 * 4)


@pytest.mark.parametrize("timestamps", [[0, 0], [-1], [121]])
def test_invalid_sample_schedule(timestamps: list[int]) -> None:
    with pytest.raises(ValidationError):
        CaptureRequest(
            request_id=uuid4(),
            video_id=VIDEO,
            title="Bad schedule",
            duration=121,
            authorized=True,
            timestamps=timestamps,
        )


def test_empty_admin_token_docker_default() -> None:
    settings = Settings(_env_file=None, capture_enabled=False, capture_admin_token="")
    assert settings.capture_admin_token is None


def test_capture_complete_and_lossless_pdf(capture_client: TestClient) -> None:
    client = capture_client
    auth = register_installation(client)
    job_id, gen = register_and_claim(client, auth)
    for ts in [0, 60, 120]:
        resp = upload(client, auth, "w1", job_id, gen, timestamp=ts, actual_time=ts)
        assert resp.status_code == 200
    comp = client.post(
        f"{PREFIX}/workers/w1/jobs/{job_id}/complete",
        params={"assignment_generation": gen},
        headers=auth,
    )
    assert comp.status_code == 200
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        job = client.get(f"{PREFIX}/jobs/{job_id}", headers=ADMIN_AUTH).json()
        if job["status"] == "completed":
            break
        time.sleep(0.02)
    assert job["status"] == "completed"
    pdf_resp = client.get(f"{PREFIX}/jobs/{job_id}/pdf", headers=ADMIN_AUTH)
    assert pdf_resp.status_code == 200
    expected_sha = hashlib.sha256(jpeg()).hexdigest()
    with pymupdf.open(stream=pdf_resp.content, filetype="pdf") as doc:
        assert len(doc) == 3
        embedded = doc.extract_image(doc[0].get_images()[0][0])
        assert hashlib.sha256(embedded["image"]).hexdigest() == expected_sha
