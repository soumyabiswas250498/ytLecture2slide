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
ADMIN_TOKEN = "test-only-admin-token-with-32-characters"
ADMIN_AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}


@pytest.fixture
def sec_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def _make_jpeg() -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 640, 360), False)
    pixmap.set_rect(pixmap.irect, (40, 80, 120))
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


def _register_installation(client: TestClient) -> dict[str, str]:
    secret = f"secret-{uuid4()}-{uuid4()}"
    created = client.post(
        f"{API}/pairing/requests",
        json={"installation_id": str(uuid4()), "secret": secret},
    )
    assert created.status_code == 200, created.text
    request_id = created.json()["request_id"]
    approved = client.post(
        f"{API}/admin/pairing/requests/{request_id}/approve",
        headers=ADMIN_AUTH,
    )
    assert approved.status_code == 200, approved.text
    polled = client.post(
        f"{API}/pairing/requests/{request_id}/poll",
        json={"secret": secret},
    )
    assert polled.status_code == 200, polled.text
    return {"Authorization": f"Bearer {polled.json()['token']}"}


def test_unauthorized_management_requests_rejected(sec_client: TestClient) -> None:
    client = sec_client
    worker_auth = _register_installation(client)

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
        ("GET", f"{API}/admin/extensions", None),
        ("POST", f"{API}/admin/pairing/requests/req-1/approve", None),
        ("POST", f"{API}/admin/pairing/requests/req-1/reject", None),
        ("POST", f"{API}/admin/extensions/{uuid4()}/revoke", None),
    ]

    for auth_headers in [{}, worker_auth, {"Authorization": "Bearer wrong-token"}]:
        for method, path, body in management_calls:
            resp = client.request(method, path, json=body, headers=auth_headers)
            assert resp.status_code == (403 if auth_headers == worker_auth else 401), (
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
            capture_admin_token=SecretStr(ADMIN_TOKEN),
        )

    # The host allowlist rejects untrusted hosts before administrative access.
    client.app.state.settings.app_env = "production"  # type: ignore[attr-defined]
    assert (
        client.get(
            f"{API}/jobs",
            headers={**ADMIN_AUTH, "Host": "remote.example.com"},
        ).status_code
        == 400
    )


def test_pairing_rate_limiting(sec_client: TestClient) -> None:
    client = sec_client
    secret = f"secret-{uuid4()}-{uuid4()}"
    created = client.post(
        f"{API}/pairing/requests",
        json={"installation_id": str(uuid4()), "secret": secret},
    )
    assert created.status_code == 200
    request_id = created.json()["request_id"]

    for _ in range(5):
        resp = client.post(
            f"{API}/pairing/requests/{request_id}/poll",
            json={"secret": "wrong-secret-of-sufficient-length-32-chars"},
        )
        assert resp.status_code == 401

    # 6th attempt is rate-limited even with valid secret
    blocked = client.post(
        f"{API}/pairing/requests/{request_id}/poll",
        json={"secret": secret},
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


def test_dashboard_admin_session_and_pairing_lifecycle(sec_client: TestClient) -> None:
    client = sec_client
    assert client.get(f"{API}/admin/session").json() == {"authenticated": False}
    assert client.post(f"{API}/admin/session", json={"token": "wrong"}).status_code == 401

    login = client.post(f"{API}/admin/session", json={"token": ADMIN_TOKEN})
    client.headers["X-CSRF-Protection"] = "1"
    assert login.status_code == 200
    assert login.json() == {"authenticated": True}
    assert "httponly" in login.headers.get("set-cookie", "").lower()
    assert client.get(f"{API}/admin/session").json() == {"authenticated": True}

    # Multiple installations can pair independently via dashboard cookie session
    inst1, inst2 = str(uuid4()), str(uuid4())
    sec1, sec2 = f"secret-1-{uuid4()}-{uuid4()}", f"secret-2-{uuid4()}-{uuid4()}"
    r1 = client.post(
        f"{API}/pairing/requests",
        json={"installation_id": inst1, "secret": sec1, "label": "Chrome Desktop"},
    ).json()
    r2 = client.post(
        f"{API}/pairing/requests",
        json={"installation_id": inst2, "secret": sec2, "label": "Chrome Laptop"},
    ).json()

    overview = client.get(f"{API}/admin/extensions").json()
    assert len(overview["pending_requests"]) == 2

    # Pending poll returns pending without token
    assert (
        client.post(
            f"{API}/pairing/requests/{r1['request_id']}/poll", json={"secret": sec1}
        ).json()["status"]
        == "pending"
    )

    # Approve inst1, reject inst2
    assert (
        client.post(f"{API}/admin/pairing/requests/{r1['request_id']}/approve").status_code == 200
    )
    assert client.post(f"{API}/admin/pairing/requests/{r2['request_id']}/reject").status_code == 200

    # Replay / theft prevention: wrong secret rejected, single-use claim enforced
    assert (
        client.post(
            f"{API}/pairing/requests/{r1['request_id']}/poll",
            json={"secret": "attacker-secret-of-sufficient-length-32"},
        ).status_code
        == 401
    )
    claimed = client.post(f"{API}/pairing/requests/{r1['request_id']}/poll", json={"secret": sec1})
    assert claimed.status_code == 200
    token1 = claimed.json()["token"]
    assert token1
    assert (
        client.post(
            f"{API}/pairing/requests/{r1['request_id']}/poll", json={"secret": sec1}
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"{API}/pairing/requests/{r2['request_id']}/poll", json={"secret": sec2}
        ).json()["status"]
        == "rejected"
    )

    # Register worker and claim job on inst1, then revoke connection
    auth1 = {"Authorization": f"Bearer {token1}"}
    assert (
        client.post(f"{API}/workers/register", json={"worker_id": "w1"}, headers=auth1).status_code
        == 200
    )
    job_id = client.post(
        f"{API}/jobs",
        json={"videos": [{"youtube_video_id": "rev00000001", "title": "Revoke", "duration": 60}]},
    ).json()["created"][0]["id"]
    assert client.post(f"{API}/workers/w1/claim", headers=auth1).json()["assigned"] is True

    revoked = client.post(f"{API}/admin/extensions/{inst1}/revoke")
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "revoked"
    assert client.get(f"{API}/workers", headers=auth1).status_code == 401
    assert client.get(f"{API}/jobs/{job_id}").json()["status"] == "queued"

    # Logout clears admin session
    assert client.delete(f"{API}/admin/session").json() == {"authenticated": False}
    assert client.get(f"{API}/admin/extensions").status_code == 401


def test_pairing_request_expiration(sec_client: TestClient) -> None:
    client = sec_client
    sec = f"secret-{uuid4()}-{uuid4()}"
    req = client.post(
        f"{API}/pairing/requests",
        json={"installation_id": str(uuid4()), "secret": sec},
    ).json()

    service = client.app.state.capture_service  # type: ignore[attr-defined]
    with service.repository.transaction() as tx:
        record = tx.get_pairing_request(req["request_id"])
        assert record is not None
        record.expires_at = time.time() - 1.0

    assert (
        client.post(
            f"{API}/admin/pairing/requests/{req['request_id']}/approve",
            headers=ADMIN_AUTH,
        ).status_code
        == 409
    )
    polled = client.post(f"{API}/pairing/requests/{req['request_id']}/poll", json={"secret": sec})
    assert polled.status_code == 200
    assert polled.json()["status"] == "expired"


def test_existing_installation_preserved_across_migration_and_restart(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import hashlib
    import sqlite3

    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "database" / "app.db"))

    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(alembic_cfg, "e1a2b3c4d5e6")

    inst_id = str(uuid4())
    raw_token = f"legacy-valid-token-{uuid4()}"
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    with sqlite3.connect(tmp_path / "database" / "app.db") as conn:
        conn.execute(
            "INSERT INTO capture_installations (id, token_hash) VALUES (?, ?)",
            (inst_id, token_hash),
        )
        conn.commit()

    command.upgrade(alembic_cfg, "head")
    settings = Settings(
        _env_file=None,
        app_env="test",
        storage_dir=tmp_path,
        capture_enabled=True,
        capture_admin_token=SecretStr(ADMIN_TOKEN),
    )
    with TestClient(create_app(settings)) as restarted:
        assert (
            restarted.get(
                f"{API}/workers", headers={"Authorization": f"Bearer {raw_token}"}
            ).status_code
            == 200
        )


def test_pending_pairing_can_poll_for_a_full_minute(sec_client: TestClient) -> None:
    secret = f"secret-{uuid4()}-{uuid4()}"
    created = sec_client.post(
        f"{API}/pairing/requests",
        json={
            "installation_id": str(uuid4()),
            "secret": secret,
        },
    )
    assert created.status_code == 200
    for _ in range(30):
        response = sec_client.post(
            f"{API}/pairing/requests/{created.json()['request_id']}/poll", json={"secret": secret}
        )
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "pending"
