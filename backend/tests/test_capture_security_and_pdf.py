"""Security and non-blocking PDF generation tests for Phase 8.2C."""

from __future__ import annotations

import threading
import time
from collections.abc import Iterator
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pymupdf
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from app.core.config import Settings
from app.domain.pdfs import PdfGenerationResult
from app.main import create_app

API = "/api/v1/capture"
PAIRING_KEY = "test-only-pairing-key-with-32-characters"
ADMIN_TOKEN = "test-only-admin-token-with-32-characters"
ADMIN_AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}


@pytest.fixture
def sec_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_pairing_key = SecretStr(PAIRING_KEY)
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def _make_jpeg() -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 640, 360), False)
    pixmap.set_rect(pixmap.irect, (40, 80, 120))
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


def _register_installation(client: TestClient) -> dict[str, str]:
    resp = client.post(
        f"{API}/register",
        json={"installation_id": str(uuid4())},
        headers={"Authorization": f"Bearer {PAIRING_KEY}"},
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['token']}"}


def test_unauthorized_management_requests_rejected(sec_client: TestClient) -> None:
    client = sec_client
    worker_auth = _register_installation(client)
    pairing_auth = {"Authorization": f"Bearer {PAIRING_KEY}"}

    created = client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "sec00000001", "title": "Sec", "duration": 60}]},
        headers=ADMIN_AUTH,
    )
    assert created.status_code == 200
    job_id = created.json()["created"][0]["id"]

    management_calls = [
        (
            "POST",
            f"{API}/jobs",
            {"videos": [{"youtube_video_id": "sec00000002", "title": "X", "duration": 60}]},
        ),
        ("GET", f"{API}/jobs", None),
        ("GET", f"{API}/jobs/{job_id}", None),
        ("POST", f"{API}/jobs/{job_id}/pause", {}),
        ("POST", f"{API}/jobs/{job_id}/resume", {}),
        ("POST", f"{API}/jobs/{job_id}/cancel", {}),
        ("POST", f"{API}/jobs/{job_id}/retry-frames", {}),
        ("POST", f"{API}/jobs/{job_id}/pdf", None),
        ("GET", f"{API}/jobs/{job_id}/pdf", None),
        ("GET", f"{API}/jobs/{job_id}/metrics", None),
        ("GET", f"{API}/admin/workers", None),
    ]

    for auth_headers in [{}, worker_auth, pairing_auth, {"Authorization": "Bearer wrong-token"}]:
        for method, path, body in management_calls:
            resp = client.request(method, path, json=body, headers=auth_headers)
            assert resp.status_code == 401, (
                f"{method} {path} with {auth_headers} returned {resp.status_code}"
            )

    # Admin token cannot be used as a worker installation token
    assert client.get(f"{API}/workers", headers=ADMIN_AUTH).status_code == 401
    assert (
        client.post(
            f"{API}/workers/register", json={"worker_id": "w1"}, headers=ADMIN_AUTH
        ).status_code
        == 401
    )


def test_csrf_origin_and_production_https_enforcement(sec_client: TestClient) -> None:
    client = sec_client
    evil_origin = {"Origin": "https://evil.example", **ADMIN_AUTH}
    assert (
        client.post(
            f"{API}/jobs",
            json={"videos": [{"youtube_video_id": "csrf0000001", "title": "CSRF", "duration": 60}]},
            headers=evil_origin,
        ).status_code
        == 403
    )
    allowed_origin = {"Origin": "http://localhost:5173", **ADMIN_AUTH}
    assert client.get(f"{API}/jobs", headers=allowed_origin).status_code == 200

    # Production settings reject non-loopback HTTP CORS origins
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            app_env="production",
            cors_origins=["http://remote.example.com"],
            capture_enabled=True,
            capture_pairing_key=SecretStr(PAIRING_KEY),
            capture_admin_token=SecretStr(ADMIN_TOKEN),
        )

    # Production runtime rejects non-loopback HTTP administrative requests
    client.app.state.settings.app_env = "production"  # type: ignore[attr-defined]
    assert (
        client.get(
            f"{API}/jobs",
            headers={**ADMIN_AUTH, "Host": "remote.example.com"},
        ).status_code
        == 403
    )


def test_pairing_rate_limiting(sec_client: TestClient) -> None:
    client = sec_client
    bad_auth = {"Authorization": "Bearer wrong-pairing-key-of-sufficient-length"}
    for _ in range(5):
        resp = client.post(
            f"{API}/register",
            json={"installation_id": str(uuid4())},
            headers=bad_auth,
        )
        assert resp.status_code == 401

    # 6th attempt is rate-limited even with valid key
    blocked = client.post(
        f"{API}/register",
        json={"installation_id": str(uuid4())},
        headers={"Authorization": f"Bearer {PAIRING_KEY}"},
    )
    assert blocked.status_code == 429


def test_non_blocking_pdf_generation_releases_worker_and_deduplicates(
    sec_client: TestClient,
) -> None:
    client = sec_client
    client.post(
        f"{API}/jobs",
        json={
            "videos": [
                {"youtube_video_id": "pdfnb000001", "title": "PDF 1", "duration": 60},
                {"youtube_video_id": "pdfnb000002", "title": "PDF 2", "duration": 60},
            ]
        },
        headers=ADMIN_AUTH,
    )
    auth = _register_installation(client)
    client.post(f"{API}/workers/register", json={"worker_id": "w1"}, headers=auth)

    claim1 = client.post(f"{API}/workers/w1/claim", headers=auth).json()
    job1_id = claim1["job"]["id"]
    gen1 = claim1["assignment_generation"]
    img = _make_jpeg()
    assert (
        client.put(
            f"{API}/workers/w1/jobs/{job1_id}/screenshots",
            params={
                "timestamp": 0,
                "actual_time": 0.0,
                "width": 640,
                "height": 360,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": gen1,
            },
            headers={**auth, "Content-Type": "image/jpeg"},
            content=img,
        ).status_code
        == 200
    )

    started = threading.Event()
    release = threading.Event()
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    real_generate = service.generator.generate
    call_count = 0

    def slow_generate(*args: object, **kwargs: object) -> PdfGenerationResult:
        nonlocal call_count
        call_count += 1
        started.set()
        release.wait(timeout=5.0)
        result: PdfGenerationResult = real_generate(*args, **kwargs)
        return result

    with patch.object(service.generator, "generate", side_effect=slow_generate):
        t0 = time.monotonic()
        comp = client.post(
            f"{API}/workers/w1/jobs/{job1_id}/complete",
            params={"assignment_generation": gen1},
            headers=auth,
        )
        elapsed = time.monotonic() - t0
        assert comp.status_code == 200
        assert comp.json()["status"] == "generating_pdf"
        assert elapsed < 0.5
        assert started.wait(timeout=2.0)

        # Duplicate PDF trigger while generating_pdf is in progress does not queue a second run
        dup_pdf = client.post(f"{API}/jobs/{job1_id}/pdf", headers=ADMIN_AUTH)
        assert dup_pdf.status_code == 200
        assert dup_pdf.json()["status"] == "generating_pdf"

        # Worker is already released and can claim & process job 2 while PDF 1 is generating
        claim2 = client.post(f"{API}/workers/w1/claim", headers=auth).json()
        assert claim2["assigned"] is True
        job2_id = claim2["job"]["id"]
        assert job2_id != job1_id
        hb = client.post(
            f"{API}/workers/w1/heartbeat",
            json={
                "job_id": job2_id,
                "assignment_generation": claim2["assignment_generation"],
                "status": "capturing",
            },
            headers=auth,
        )
        assert hb.status_code == 200

        release.set()

    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        j1 = client.get(f"{API}/jobs/{job1_id}", headers=ADMIN_AUTH).json()
        if j1["status"] == "completed":
            break
        time.sleep(0.02)
    assert j1["status"] == "completed"
    assert call_count == 1


def test_interrupted_pdf_generation_recovers_on_restart(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "database" / "app.db"))

    from alembic import command
    from alembic.config import Config

    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(alembic_cfg, "head")

    settings = Settings(
        _env_file=None,
        app_env="test",
        storage_dir=tmp_path,
        capture_enabled=True,
        capture_pairing_key=SecretStr(PAIRING_KEY),
        capture_admin_token=SecretStr(ADMIN_TOKEN),
    )

    with TestClient(create_app(settings)) as client:
        created = client.post(
            f"{API}/jobs",
            json={
                "videos": [{"youtube_video_id": "recpdf00001", "title": "Rec PDF", "duration": 60}]
            },
            headers=ADMIN_AUTH,
        ).json()["created"]
        job_id = created[0]["id"]
        auth = _register_installation(client)
        client.post(f"{API}/workers/register", json={"worker_id": "w1"}, headers=auth)
        claim = client.post(f"{API}/workers/w1/claim", headers=auth).json()
        gen = claim["assignment_generation"]
        assert (
            client.put(
                f"{API}/workers/w1/jobs/{job_id}/screenshots",
                params={
                    "timestamp": 0,
                    "actual_time": 0.0,
                    "width": 640,
                    "height": 360,
                    "seek_ms": 1,
                    "capture_ms": 1,
                    "assignment_generation": gen,
                },
                headers={**auth, "Content-Type": "image/jpeg"},
                content=_make_jpeg(),
            ).status_code
            == 200
        )
        # Simulate crash while status=generating_pdf with all frames committed
        service = client.app.state.capture_service  # type: ignore[attr-defined]
        with service.repository.transaction() as tx:
            job = tx.job(None, job_id)
            job.status = "generating_pdf"
            tx.save(None, job)

    with TestClient(create_app(settings)) as restarted:
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            j = restarted.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()
            if j["status"] == "completed":
                break
            time.sleep(0.02)
        assert j["status"] == "completed"
        assert restarted.get(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH).status_code == 200
