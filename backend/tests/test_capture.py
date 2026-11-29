"""POC API regressions: ownership, idempotence, completeness and recovery."""

import hashlib
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pymupdf
import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import SecretStr, ValidationError

from app.core.config import Settings
from app.domain.capture import CaptureError, CaptureRequest
from app.infrastructure.capture_images import jpeg_dimensions

PREFIX = "/api/v1/capture-poc"
PAIRING_KEY = "test-only-pairing-key-with-32-characters"
VIDEO = "KJ0OdCpIcZ4"


@pytest.fixture
def capture_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_pairing_key = SecretStr(PAIRING_KEY)
    yield migrated_client


def register(client: TestClient) -> dict[str, str]:
    response = client.post(
        f"{PREFIX}/register",
        json={"installation_id": str(uuid4())},
        headers={"Authorization": f"Bearer {PAIRING_KEY}"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def create(client: TestClient, auth: dict[str, str], **overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "request_id": str(uuid4()),
        "video_id": VIDEO,
        "title": "Authorized lecture",
        "duration": 121,
        "authorized": True,
    }
    payload.update(overrides)
    response = client.post(f"{PREFIX}/jobs", json=payload, headers=auth)
    assert response.status_code == 200, response.text
    return response.json()  # type: ignore[no-any-return]


def transition(
    client: TestClient, auth: dict[str, str], job_id: object, status: str, confirmed: bool = True
) -> Response:
    return client.patch(
        f"{PREFIX}/jobs/{job_id}",
        headers=auth,
        json={"status": status, "access_confirmed": confirmed},
    )


def jpeg() -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 1280, 720), False)
    pixmap.set_rect(pixmap.irect, (30, 60, 90))
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


def upload(
    client: TestClient,
    auth: dict[str, str],
    job_id: object,
    **overrides: str | int | float,
) -> Response:
    params: dict[str, str | int | float] = {
        "timestamp": 0,
        "actual_time": overrides.get("timestamp", 0),
        "width": 1280,
        "height": 720,
        "strategy": "visible",
        "seek_ms": 100,
        "capture_ms": 25,
    }
    params.update(overrides)
    return client.put(
        f"{PREFIX}/jobs/{job_id}/screenshots",
        params=params,
        headers={**auth, "Content-Type": "image/jpeg"},
        content=jpeg(),
    )


def test_disabled_by_default(migrated_client: TestClient) -> None:
    assert migrated_client.get(f"{PREFIX}/health").status_code == 404
    with pytest.raises(ValidationError):
        Settings(_env_file=None, capture_enabled=True)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, capture_pairing_key="short")


def test_registration_auth_and_rotation(capture_client: TestClient) -> None:
    client = capture_client
    installation = {"installation_id": str(uuid4())}
    assert client.post(f"{PREFIX}/register", json=installation).status_code == 401
    assert client.get(f"{PREFIX}/health").status_code == 401
    bootstrap = {"Authorization": f"Bearer {PAIRING_KEY}"}
    first = client.post(f"{PREFIX}/register", json=installation, headers=bootstrap).json()["token"]
    client.post(f"{PREFIX}/register", json=installation, headers=bootstrap)
    assert (
        client.get(f"{PREFIX}/health", headers={"Authorization": f"Bearer {first}"}).status_code
        == 401
    )
    assert client.get(f"{PREFIX}/health", headers=register(client)).status_code == 200


def test_ownership_and_create_idempotence(capture_client: TestClient) -> None:
    client = capture_client
    auth = register(client)
    job = create(client, auth)
    payload = job["request"]
    assert isinstance(payload, dict)
    response = client.post(f"{PREFIX}/jobs", json=payload, headers=auth)
    assert response.json()["id"] == job["id"]
    assert (
        client.post(
            f"{PREFIX}/jobs", json={**payload, "title": "changed"}, headers=auth
        ).status_code
        == 409
    )
    other = register(client)
    assert client.get(f"{PREFIX}/jobs/{job['id']}", headers=other).status_code == 404
    assert upload(client, other, job["id"]).status_code == 404
    assert client.get(f"{PREFIX}/jobs", headers=other).json() == []
    assert (
        client.post(
            f"{PREFIX}/jobs", json={**payload, "request_id": str(uuid4())}, headers=auth
        ).status_code
        == 409
    )


def test_capture_resume_completion_and_lossless_pdf(capture_client: TestClient) -> None:
    client = capture_client
    auth = register(client)
    job = create(client, auth)
    job_id = job["id"]
    assert job["timestamps"] == [0, 60, 120]
    assert upload(client, auth, job_id).status_code == 409
    assert transition(client, auth, job_id, "capturing", False).status_code == 409
    assert transition(client, auth, job_id, "capturing").status_code == 200
    assert upload(client, auth, job_id).status_code == 200
    assert upload(client, auth, job_id).status_code == 200
    assert client.post(f"{PREFIX}/jobs/{job_id}/complete", headers=auth).status_code == 409
    assert transition(client, auth, job_id, "awaiting_user_action").status_code == 200
    assert client.get(f"{PREFIX}/jobs/{job_id}", headers=auth).json()["captured"] == [0]
    assert upload(client, auth, job_id, timestamp=60).status_code == 409
    transition(client, auth, job_id, "capturing")
    for timestamp in [60, 120]:
        assert upload(client, auth, job_id, timestamp=timestamp).status_code == 200
    assert (
        client.post(f"{PREFIX}/jobs/{job_id}/complete", headers=auth).json()["status"]
        == "completed"
    )
    assert client.post(f"{PREFIX}/jobs/{job_id}/complete", headers=auth).status_code == 200
    assert client.post(f"{PREFIX}/jobs/{job_id}/pdf", headers=auth).status_code == 200
    pdf = client.get(f"{PREFIX}/jobs/{job_id}/pdf", headers=auth)
    assert pdf.status_code == 200
    with pymupdf.open(stream=pdf.content, filetype="pdf") as document:
        assert len(document) == 3
        for page in document:
            extracted = document.extract_image(page.get_images()[0][0])
            assert (extracted["width"], extracted["height"]) == (1280, 720)
            assert hashlib.sha256(extracted["image"]).digest() == hashlib.sha256(jpeg()).digest()
    metrics = client.get(f"{PREFIX}/jobs/{job_id}/metrics", headers=auth).json()
    assert metrics["uploaded_bytes"] == len(jpeg()) * 3
    assert metrics["average_seek_ms"] == 100
    assert metrics["job"]["interventions"] == 1
    assert transition(client, auth, job_id, "capturing").status_code == 409


@pytest.mark.parametrize(
    "changes",
    [
        {"timestamp": 10},
        {"actual_time": 2},
        {"width": 1281},
        {"strategy": "unknown"},
        {"seek_ms": -1},
        {"actual_time": "nan"},
    ],
)
def test_bad_frame_metadata(
    capture_client: TestClient, changes: dict[str, str | int | float]
) -> None:
    client = capture_client
    auth = register(client)
    job = create(client, auth)
    transition(client, auth, job["id"], "capturing")
    assert upload(client, auth, job["id"], **changes).status_code == 422
    assert client.get(f"{PREFIX}/jobs/{job['id']}", headers=auth).json()["captured"] == []


def test_upload_limits_types_and_conflicts(capture_client: TestClient) -> None:
    client = capture_client
    auth = register(client)
    job = create(client, auth)
    transition(client, auth, job["id"], "capturing")
    assert upload(client, auth, job["id"]).status_code == 200
    path = f"{PREFIX}/jobs/{job['id']}/screenshots"
    params: dict[str, str | int | float] = {
        "timestamp": 0,
        "actual_time": 0,
        "width": 1280,
        "height": 720,
        "strategy": "canvas",
        "seek_ms": 0,
        "capture_ms": 0,
    }
    assert client.put(path, params=params, content=jpeg(), headers=auth).status_code == 415
    headers = {**auth, "Content-Type": "image/jpeg"}
    assert (
        client.put(path, params=params, content=b"not a JPEG", headers=headers).status_code == 422
    )
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 1280, 720), False)
    pixmap.set_rect(pixmap.irect, (200, 20, 10))
    assert (
        client.put(path, params=params, content=pixmap.tobytes("jpeg"), headers=headers).status_code
        == 409
    )
    client.app.state.settings.capture_max_upload_bytes = 1024  # type: ignore[attr-defined]
    assert upload(client, auth, job["id"]).status_code == 413


def test_cancel_and_pdf_integrity_failure(capture_client: TestClient) -> None:
    client = capture_client
    auth = register(client)
    job = create(client, auth, timestamps=[0])
    job_id = job["id"]
    transition(client, auth, job_id, "capturing")
    upload(client, auth, job_id)
    client.post(f"{PREFIX}/jobs/{job_id}/complete", headers=auth)
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    (service.root / str(job_id) / "0.jpg").write_bytes(b"corrupt")
    assert client.post(f"{PREFIX}/jobs/{job_id}/pdf", headers=auth).status_code == 409
    # Same-byte retry restores a damaged published file without a duplicate row.
    assert upload(client, auth, job_id).status_code == 200
    assert client.post(f"{PREFIX}/jobs/{job_id}/pdf", headers=auth).status_code == 200
    next_job = create(client, auth)
    transition(client, auth, next_job["id"], "cancelled")
    assert transition(client, auth, next_job["id"], "capturing").status_code == 409


def test_header_pixel_limit_and_truncation() -> None:
    with pytest.raises(CaptureError):
        jpeg_dimensions(jpeg(), 100)
    with pytest.raises(CaptureError):
        jpeg_dimensions(jpeg()[:-10], 1280 * 720)


def test_parallel_create_is_retry_safe(capture_client: TestClient) -> None:
    client = capture_client
    auth = register(client)
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    owner = service.authenticate(auth["Authorization"].removeprefix("Bearer "))
    payload = CaptureRequest(
        request_id=uuid4(), video_id=VIDEO, title="Concurrent", duration=60, authorized=True
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(service.create, owner, payload) for _ in range(2)]
        ids = [future.result().id for future in futures]
    assert ids[0] == ids[1]


@pytest.mark.parametrize("timestamps", [[0, 0], [-1], [121]])
def test_invalid_sample_schedule(timestamps: list[int]) -> None:
    with pytest.raises(ValidationError):
        CaptureRequest(
            request_id=uuid4(),
            video_id=VIDEO,
            title="Samples",
            duration=121,
            authorized=True,
            timestamps=timestamps,
        )


def test_empty_pairing_key_docker_default() -> None:
    assert Settings(_env_file=None, capture_pairing_key="").capture_pairing_key is None
    with pytest.raises(ValidationError):
        Settings(_env_file=None, capture_enabled=True, capture_pairing_key="")


def test_failed_job_cannot_overlap_new_job(capture_client: TestClient) -> None:
    client = capture_client
    auth = register(client)
    first = create(client, auth)
    transition(client, auth, first["id"], "failed")
    create(client, auth)
    assert transition(client, auth, first["id"], "capturing").status_code == 409


def test_capture_survives_application_recreation(capture_client: TestClient) -> None:
    from app.main import create_app

    auth = register(capture_client)
    job = create(capture_client, auth)
    transition(capture_client, auth, job["id"], "capturing")
    upload(capture_client, auth, job["id"])
    settings = capture_client.app.state.settings  # type: ignore[attr-defined]
    with TestClient(create_app(settings)) as restarted:
        state = restarted.get(f"{PREFIX}/jobs/{job['id']}", headers=auth)
        assert state.json()["captured"] == [0]
        assert upload(restarted, auth, job["id"], timestamp=60).status_code == 200
        assert restarted.get(f"{PREFIX}/jobs/{job['id']}", headers=auth).json()["captured"] == [
            0,
            60,
        ]


def test_retry_after_file_publication_before_database_commit(
    capture_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.repositories.capture import CaptureTransaction

    auth = register(capture_client)
    job = create(capture_client, auth)
    transition(capture_client, auth, job["id"], "capturing")

    def interrupted(self: CaptureTransaction, job_id: str, frame: object) -> None:
        raise OSError("Simulated interruption after atomic JPEG publication")

    with monkeypatch.context() as context:
        context.setattr(CaptureTransaction, "add_frame", interrupted)
        assert upload(capture_client, auth, job["id"]).status_code == 500
    assert capture_client.get(f"{PREFIX}/jobs/{job['id']}", headers=auth).json()["captured"] == []
    assert upload(capture_client, auth, job["id"]).status_code == 200
    assert capture_client.get(f"{PREFIX}/jobs/{job['id']}", headers=auth).json()["captured"] == [0]


def test_global_capture_concurrency_is_configurable(capture_client: TestClient) -> None:
    first_auth, second_auth = register(capture_client), register(capture_client)
    first, second = create(capture_client, first_auth), create(capture_client, second_auth)
    assert transition(capture_client, first_auth, first["id"], "capturing").status_code == 200
    assert transition(capture_client, second_auth, second["id"], "capturing").status_code == 409
    capture_client.app.state.settings.capture_concurrent_limit = 2  # type: ignore[attr-defined]
    assert transition(capture_client, second_auth, second["id"], "capturing").status_code == 200
