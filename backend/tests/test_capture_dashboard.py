"""Dashboard regression coverage with isolated databases and real local image/PDF bytes."""

import io
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path
from unittest.mock import patch

import pymupdf
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from test_capture_orchestration import (
    ADMIN_AUTH,
    ADMIN_TOKEN,
    API,
    _make_jpeg,
    _register_installation,
    _register_worker,
    _seed_video,
    _wait_for_pdf,
)

from app.repositories.pdfs import PdfRepository


@pytest.fixture
def dashboard_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    settings.capture_concurrent_limit = 4
    yield migrated_client


def queue(client: TestClient, video_id: int, *, regenerate: bool = False) -> str:
    response = client.post(
        f"{API}/jobs",
        headers=ADMIN_AUTH,
        json={"videos": [{"video_db_id": video_id}], "regenerate": regenerate},
    )
    assert response.status_code == 200, response.text
    return str(response.json()["created"][0]["id"])


def complete_pdf(client: TestClient, video_id: int, *, regenerate: bool = False) -> str:
    job_id = queue(client, video_id, regenerate=regenerate)
    auth = _register_installation(client)
    _register_worker(client, auth, "worker-1")
    claim = client.post(f"{API}/workers/worker-1/claim", headers=auth, json={}).json()
    assert claim["job"]["id"] == job_id
    generation = claim["assignment_generation"]
    for timestamp in claim["job"]["timestamps"]:
        response = client.put(
            f"{API}/workers/worker-1/jobs/{job_id}/screenshots",
            headers={**auth, "Content-Type": "image/jpeg"},
            content=_make_jpeg(),
            params={
                "timestamp": timestamp,
                "actual_time": timestamp,
                "width": 1280,
                "height": 720,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": generation,
            },
        )
        assert response.status_code == 200, response.text
    response = client.post(
        f"{API}/workers/worker-1/jobs/{job_id}/complete",
        headers=auth,
        params={"assignment_generation": generation},
    )
    assert response.status_code == 200, response.text
    assert _wait_for_pdf(client, job_id)["status"] == "completed"
    return job_id


def test_dashboard_statistics_duplicates_and_exclusions(dashboard_client: TestClient) -> None:
    client = dashboard_client
    video_id = _seed_video(client, "dash0000001", "Algebra", duration=120)
    _seed_video(client, "dash0000002", "Geometry", duration=120)
    queue(client, video_id)
    second = client.post(
        f"{API}/jobs", headers=ADMIN_AUTH, json={"videos": [{"video_db_id": video_id}]}
    ).json()
    assert second["skipped"][0]["reason"] == "duplicate_unfinished_job"
    stats = client.get(f"{API}/dashboard", headers=ADMIN_AUTH).json()
    assert stats["discovered"] == 2
    assert stats["eligible_unprocessed"] == 1
    assert stats["queued"] == 1
    assert stats["capacity"] == 4
    assert client.get(f"{API}/dashboard").status_code == 401


def test_paginated_jobs_latest_per_video_and_no_jpeg_reads(dashboard_client: TestClient) -> None:
    client = dashboard_client
    first = _seed_video(client, "dash0000003", "First lecture", duration=120)
    second = _seed_video(client, "dash0000004", "Second lecture", duration=120)
    job_id = queue(client, first)
    client.post(f"{API}/jobs/{job_id}/cancel", headers=ADMIN_AUTH, json={})
    latest = queue(client, first)
    queue(client, second)
    with patch(
        "app.services.capture.inspect_job_frames",
        side_effect=AssertionError("Dashboard must not hash JPEGs"),
    ):
        response = client.get(f"{API}/dashboard/jobs", headers=ADMIN_AUTH, params={"page_size": 1})
        assert response.status_code == 200, response.text
        assert response.json()["total"] == 3
        assert len(response.json()["items"]) == 1
        filtered = client.get(
            f"{API}/dashboard/jobs", headers=ADMIN_AUTH, params={"video_ids": first}
        ).json()
        assert filtered["total"] == 1
        assert filtered["items"][0]["id"] == latest
        assert client.get(f"{API}/jobs/{latest}", headers=ADMIN_AUTH).status_code == 200
        assert client.get(f"{API}/jobs", headers=ADMIN_AUTH).status_code == 200
    searched = client.get(
        f"{API}/dashboard/jobs", headers=ADMIN_AUTH, params={"search": "Second"}
    ).json()
    assert searched["total"] == 1
    assert client.get(f"{API}/dashboard/jobs?page_size=101", headers=ADMIN_AUTH).status_code == 422


def test_settings_persist_and_leave_existing_schedules_unchanged(
    dashboard_client: TestClient,
) -> None:
    client = dashboard_client
    first = _seed_video(client, "dash0000005", "Before settings", duration=185)
    job_id = queue(client, first)
    saved = client.put(
        f"{API}/admin/settings",
        headers=ADMIN_AUTH,
        json={"concurrent_videos": 2, "interval_seconds": 90},
    )
    assert saved.status_code == 200, saved.text
    assert client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()["timestamps"] == [
        0,
        60,
        120,
        180,
    ]
    second = _seed_video(client, "dash0000006", "After settings", duration=185)
    new_job = queue(client, second)
    assert client.get(f"{API}/jobs/{new_job}", headers=ADMIN_AUTH).json()["timestamps"] == [
        0,
        90,
        180,
    ]
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    service.settings.capture_interval_seconds = 60
    service.load_dashboard_settings()
    assert service.dashboard_settings().interval_seconds == 90
    assert (
        client.put(
            f"{API}/admin/settings",
            headers=ADMIN_AUTH,
            json={"concurrent_videos": 5, "interval_seconds": 90},
        ).status_code
        == 422
    )


def test_cookie_session_csrf_expiry_and_library_authentication(
    dashboard_client: TestClient,
) -> None:
    client = dashboard_client
    login = client.post(f"{API}/admin/session", json={"token": ADMIN_TOKEN})
    assert "httponly" in login.headers["set-cookie"].lower()
    payload = {"concurrent_videos": 2, "interval_seconds": 60}
    assert client.put(f"{API}/admin/settings", json=payload).status_code == 403
    assert (
        client.put(
            f"{API}/admin/settings",
            json=payload,
            headers={"X-CSRF-Protection": "1", "Origin": "https://evil.example"},
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"{API}/admin/settings", json=payload, headers={"X-CSRF-Protection": "1"}
        ).status_code
        == 200
    )
    assert client.get("/api/v1/pdfs").status_code == 200
    client.delete(f"{API}/admin/session", headers={"X-CSRF-Protection": "1"})
    assert client.get("/api/v1/pdfs").status_code == 401
    assert client.get("/api/v1/pdfs/1/preview").status_code == 401
    assert client.get("/api/v1/pdfs/1/download").status_code == 401
    assert client.post("/api/v1/pdfs/download-zip", json={"video_ids": [1]}).status_code == 401


def test_screenshot_preview_pdf_library_zip_and_historical_preservation(
    dashboard_client: TestClient,
) -> None:
    client = dashboard_client
    video_id = _seed_video(client, "dash0000007", "Captured lecture", duration=65)
    # Seed an actual historical PDF for this same video. Both must remain accessible.
    pdf_repo = PdfRepository(client.app.state.sessions)  # type: ignore[attr-defined]
    root = client.app.state.settings.pdf_dir  # type: ignore[attr-defined]
    path = Path(root) / "historical.pdf"
    with pymupdf.open() as document:
        document.new_page()
        document.save(path)
    historical_bytes = path.read_bytes()
    pdf_repo.save(
        video_id,
        status="generated",
        pdf_path=str(path),
        pdf_filename="historical.pdf",
        page_count=1,
        file_size_bytes=len(historical_bytes),
    )
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    completed = complete_pdf(client, video_id, regenerate=True)
    frames = client.get(f"{API}/jobs/{completed}/screenshots", headers=ADMIN_AUTH).json()
    assert [item["timestamp"] for item in frames["items"]] == [0, 60]
    assert frames["items"][0]["frame"]["width"] == 1280
    assert client.get(f"{API}/jobs/{completed}/screenshots/0").status_code == 401
    image = client.get(f"{API}/jobs/{completed}/screenshots/0", headers=ADMIN_AUTH)
    assert image.headers["content-type"] == "image/jpeg"
    assert (
        client.get(f"{API}/jobs/{completed}/screenshots/1", headers=ADMIN_AUTH).status_code == 404
    )
    library = client.get("/api/v1/pdfs", headers=ADMIN_AUTH)
    assert library.status_code == 200, library.text
    assert library.json()["total"] == 2
    capture_item = next(item for item in library.json()["items"] if item["capture_job_id"])
    assert capture_item["capture_job_id"] == completed
    assert capture_item["screenshot_count"] == 2
    assert (
        client.get(f"{API}/jobs/{completed}/pdf?preview=true", headers=ADMIN_AUTH)
        .headers["content-disposition"]
        .startswith("inline")
    )
    bundle = client.post(
        "/api/v1/pdfs/download-zip",
        headers=ADMIN_AUTH,
        json={"video_ids": [video_id], "capture_job_ids": [completed]},
    )
    assert bundle.status_code == 200, bundle.text
    with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
        assert len(archive.namelist()) == 2
        assert archive.read("historical.pdf") == historical_bytes
    assert path.read_bytes() == historical_bytes
    assert client.delete(f"{API}/jobs/{completed}/pdf", headers=ADMIN_AUTH).status_code == 200
    assert client.get("/api/v1/pdfs", headers=ADMIN_AUTH).json()["total"] == 1
    assert (service.root / completed / "0.jpg").is_file()
    assert path.read_bytes() == historical_bytes


def test_four_workers_report_errors_independently(dashboard_client: TestClient) -> None:
    client = dashboard_client
    auth = _register_installation(client)
    for index in range(4):
        _register_worker(client, auth, f"worker-{index}")
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    with service.repository.transaction() as tx:
        workers = tx.list_workers()
        workers[0].status = "error"
        workers[0].last_error = "Upload failure"
        tx.upsert_worker(workers[0], now=time.time())
        workers[1].last_heartbeat_at = 0
        tx.upsert_worker(workers[1], now=time.time())
    result = client.get(f"{API}/admin/workers", headers=ADMIN_AUTH).json()
    assert [worker["status"] for worker in result] == ["error", "offline", "idle", "idle"]


def test_cancel_pdf_regeneration_preserves_previous_pdf(dashboard_client: TestClient) -> None:
    import threading

    client = dashboard_client
    video_id = _seed_video(client, "dash0000008", "Cancellation fixture", duration=60)
    job_id = complete_pdf(client, video_id)
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    path = service.pdf_path(None, job_id)
    previous_bytes = path.read_bytes()
    started = threading.Event()
    release = threading.Event()
    original_generate = service.generator.generate

    def delayed_generate(*args: object, **kwargs: object) -> object:
        started.set()
        assert release.wait(5)
        return original_generate(*args, **kwargs)

    with patch.object(service.generator, "generate", side_effect=delayed_generate):
        response = client.post(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH, json={})
        assert response.status_code == 200, response.text
        assert started.wait(5)
        pending = service._pdf_futures[job_id]
        try:
            cancelled = client.post(f"{API}/jobs/{job_id}/cancel", headers=ADMIN_AUTH, json={})
            assert cancelled.json()["status"] == "cancelled"
        finally:
            release.set()
        pending.result(timeout=5)
    assert client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()["status"] == "cancelled"
    assert path.read_bytes() == previous_bytes
    assert not list(path.parent.glob("*.pending.pdf"))
    duplicate = client.post(
        f"{API}/jobs", headers=ADMIN_AUTH, json={"videos": [{"video_db_id": video_id}]}
    ).json()
    assert duplicate["created"] == []
    assert duplicate["skipped"][0]["reason"] == "valid_completed_pdf_exists"


def test_failed_pdf_publication_preserves_previous_pdf(
    dashboard_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = dashboard_client
    video_id = _seed_video(client, "dash0000009", "Publication fixture", duration=60)
    job_id = complete_pdf(client, video_id)
    service = client.app.state.capture_service  # type: ignore[attr-defined]
    path = service.pdf_path(None, job_id)
    previous_bytes = path.read_bytes()
    original_replace = Path.replace

    def fail_pending_publish(source: Path, target: str | Path) -> Path:
        if source.name.endswith(".pending.pdf"):
            raise PermissionError("Test publication denied")
        return original_replace(source, target)

    monkeypatch.setattr(Path, "replace", fail_pending_publish)
    response = client.post(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH, json={})
    assert response.status_code == 200, response.text
    failed = _wait_for_pdf(client, job_id)
    assert failed["status"] == "failed"
    assert "PDF publication failed" in str(failed["message"])
    assert path.read_bytes() == previous_bytes
    assert (path.parent / "0.jpg").is_file()
