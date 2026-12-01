"""Capture API regressions: security, upload limits, validation, and legacy removal."""

from collections.abc import Iterator
from uuid import uuid4

import pymupdf
import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient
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


def jpeg() -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 1280, 720), False)
    pixmap.set_rect(pixmap.irect, (30, 60, 90))
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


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
