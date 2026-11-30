"""Retention cannot destroy the only recoverable copy of a screenshot."""

import hashlib
from pathlib import Path
from unittest.mock import patch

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
    _wait_for_pdf,
)

from app.infrastructure.capture_images import verify_jpeg_file
from app.services.capture_storage import CaptureStorageService, RetentionPolicy


@pytest.fixture
def storage_client(migrated_client: TestClient) -> TestClient:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    return migrated_client


def completed_capture(client: TestClient) -> tuple[str, bytes]:
    response = client.post(
        f"{API}/jobs",
        headers=ADMIN_AUTH,
        json={
            "videos": [
                {
                    "youtube_video_id": "storage0001",
                    "title": "Storage fixture",
                    "duration": 125,
                }
            ]
        },
    )
    assert response.status_code == 200, response.text
    job_id = response.json()["created"][0]["id"]
    auth = _register_installation(client)
    _register_worker(client, auth, "storage")
    claim = client.post(f"{API}/workers/storage/claim", headers=auth).json()
    jpeg = _make_jpeg(854, 480)
    generation = claim["assignment_generation"]
    for timestamp in claim["job"]["timestamps"]:
        response = client.put(
            f"{API}/workers/storage/jobs/{job_id}/screenshots",
            headers={
                **auth,
                "Content-Type": "image/jpeg",
            },
            params={
                "timestamp": timestamp,
                "actual_time": timestamp,
                "width": 854,
                "height": 480,
                "seek_ms": 1,
                "capture_ms": 1,
                "assignment_generation": generation,
            },
            content=jpeg,
        )
        assert response.status_code == 200, response.text
    response = client.post(
        f"{API}/workers/storage/jobs/{job_id}/complete",
        headers=auth,
        params={"assignment_generation": generation},
    )
    assert response.status_code == 200, response.text
    assert _wait_for_pdf(client, job_id)["status"] == "completed"
    return job_id, jpeg


def test_cleanup_preview_regenerate_and_delete(storage_client: TestClient) -> None:
    client = storage_client
    job_id, jpeg = completed_capture(client)
    capture = client.app.state.capture_service  # type: ignore[attr-defined]
    storage = CaptureStorageService(capture)
    assert storage.policy().automatic_deletion is False
    assert storage.inspect().reclaimable_bytes == 0
    storage.save_policy(RetentionPolicy(retention_days=0))
    assert storage.inspect().reclaimable_bytes == len(jpeg) * 3
    dry = client.post(f"{API}/admin/storage/cleanup", headers=ADMIN_AUTH).json()
    assert dry["dry_run"] and dry["cleaned_files"] == 0
    cleaned = client.post(f"{API}/admin/storage/cleanup?dry_run=false", headers=ADMIN_AUTH)
    assert cleaned.status_code == 200, cleaned.text
    assert cleaned.json()["cleaned_files"] == 3
    assert not list(capture._job_dir(job_id).glob("*.jpg"))
    assert storage.inspect(dry_run=False).cleaned_files == 0
    preview = client.get(f"{API}/jobs/{job_id}/screenshots/60", headers=ADMIN_AUTH)
    assert preview.content == jpeg
    assert len(list(capture._job_dir(job_id).glob("*.jpg"))) == 1
    capture.generate_pdf(None, job_id, wait=True)
    assert capture.get(None, job_id).status == "completed"
    assert storage.inspect(dry_run=False).cleaned_files == 3
    response = client.delete(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH)
    assert response.status_code == 200
    assert len(list(capture._job_dir(job_id).glob("*.jpg"))) == 3
    assert not capture.get(None, job_id).screenshots_archived
    capture.generate_pdf(None, job_id, wait=True)
    assert capture.get(None, job_id).pdf_size > 0


@pytest.mark.parametrize(
    "status", ["paused", "failed", "awaiting_user_action", "capturing", "generating_pdf"]
)
def test_noncompleted_jobs_protected(storage_client: TestClient, status: str) -> None:
    client = storage_client
    job_id, _ = completed_capture(client)
    capture = client.app.state.capture_service  # type: ignore[attr-defined]
    with capture.repository.transaction() as tx:
        job = tx.job(None, job_id)
        job.status = status
        tx.save(None, job)
    storage = CaptureStorageService(capture)
    storage.save_policy(RetentionPolicy(retention_days=0))
    assert storage.inspect(dry_run=False).cleaned_files == 0
    assert len(list(capture._job_dir(job_id).glob("*.jpg"))) == 3


@pytest.mark.parametrize("damage", ["pdf", "jpeg", "missing", "symlink", "metadata"])
def test_cleanup_rejects_damage(storage_client: TestClient, damage: str) -> None:
    client = storage_client
    job_id, _ = completed_capture(client)
    capture = client.app.state.capture_service  # type: ignore[attr-defined]
    source = capture._frame_path(job_id, 0)
    if damage == "pdf":
        capture._pdf_file_path(job_id).write_bytes(b"invalid")
    elif damage == "jpeg":
        source.write_bytes(b"invalid")
    elif damage == "missing":
        source.unlink()
    elif damage == "symlink":
        source.unlink()
        source.symlink_to(capture._frame_path(job_id, 60))
    else:
        with capture.repository.transaction() as tx:
            job = tx.job(None, job_id)
            job.pdf_size += 1
            tx.save(None, job)
    storage = CaptureStorageService(capture)
    storage.save_policy(RetentionPolicy(retention_days=0))
    result = storage.inspect(dry_run=False)
    assert result.cleaned_files == 0 and result.errors
    assert capture._frame_path(job_id, 60).is_file()


def test_cleanup_interruption_marker_allows_recovery(storage_client: TestClient) -> None:
    job_id, jpeg = completed_capture(storage_client)
    capture = storage_client.app.state.capture_service  # type: ignore[attr-defined]
    storage = CaptureStorageService(capture)
    storage.save_policy(RetentionPolicy(retention_days=0))
    original_unlink = Path.unlink

    def interrupt(path: Path, *args: object, **kwargs: object) -> None:
        if path.name == "60.jpg":
            raise OSError("simulated interrupted deletion")
        original_unlink(path)

    with patch.object(Path, "unlink", interrupt):
        assert storage.inspect(dry_run=False).errors
    assert capture.get(None, job_id).screenshots_archived
    assert (
        storage_client.get(f"{API}/jobs/{job_id}/screenshots/0", headers=ADMIN_AUTH).content == jpeg
    )
    assert storage.inspect(dry_run=False).cleaned_files == 3


def test_storage_auth_and_policy(storage_client: TestClient) -> None:
    client = storage_client
    assert client.get(f"{API}/admin/storage").status_code == 401
    assert client.post(f"{API}/admin/storage/cleanup?dry_run=false").status_code == 401
    assert (
        client.put(
            f"{API}/admin/storage/policy",
            headers=ADMIN_AUTH,
            json={"retention_days": 0, "automatic_deletion": True},
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"{API}/admin/storage/policy", headers=ADMIN_AUTH, json={"retention_days": -1}
        ).status_code
        == 422
    )


def test_verification_cache_invalidates_on_same_size_change(tmp_path: Path) -> None:
    path = tmp_path / "frame.jpg"
    jpeg = _make_jpeg(854, 480)
    path.write_bytes(jpeg)
    digest = hashlib.sha256(jpeg).hexdigest()
    assert verify_jpeg_file(path, digest)
    assert verify_jpeg_file(path, digest)
    changed = bytearray(jpeg)
    changed[30] ^= 1
    path.write_bytes(changed)
    assert not verify_jpeg_file(path, digest)


def test_pdf_symlink_not_served(storage_client: TestClient, tmp_path: Path) -> None:
    job_id, _ = completed_capture(storage_client)
    capture = storage_client.app.state.capture_service  # type: ignore[attr-defined]
    pdf = capture._pdf_file_path(job_id)
    pdf.unlink()
    outside = tmp_path / "private.txt"
    outside.write_bytes(b"private")
    pdf.symlink_to(outside)
    response = storage_client.get(f"{API}/jobs/{job_id}/pdf", headers=ADMIN_AUTH)
    assert response.status_code == 404
    assert response.content != b"private"


def test_preview_and_cleanup_can_run_concurrently(storage_client: TestClient) -> None:
    from concurrent.futures import ThreadPoolExecutor

    job_id, jpeg = completed_capture(storage_client)
    capture = storage_client.app.state.capture_service  # type: ignore[attr-defined]
    storage = CaptureStorageService(capture)
    storage.save_policy(RetentionPolicy(retention_days=0))

    def preview() -> None:
        for _ in range(10):
            response = storage_client.get(f"{API}/jobs/{job_id}/screenshots/0", headers=ADMIN_AUTH)
            assert response.status_code == 200 and response.content == jpeg

    with ThreadPoolExecutor(max_workers=2) as workers:
        request = workers.submit(preview)
        for _ in range(10):
            storage.inspect(dry_run=False)
        request.result()
