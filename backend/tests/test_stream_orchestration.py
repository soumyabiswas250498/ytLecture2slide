"""Simulated REST workers exercise stream orchestration without Chrome or media transfer."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import SecretStr, ValidationError
from test_capture_orchestration import (
    ADMIN_AUTH,
    ADMIN_TOKEN,
    _register_installation,
    _register_worker,
)

from app.domain.capture import CaptureError
from app.domain.stream import STAGES, TRANSITIONS, StreamJob, TransferProgress, validate_transition
from app.main import create_app
from app.services.stream import StreamService

API = "/api/v1/stream"


@pytest.fixture
def stream_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def controller(client: TestClient) -> StreamService:
    result: StreamService = client.app.state.stream_service  # type: ignore[attr-defined]
    return result


def create(client: TestClient, index: int = 0) -> StreamJob:
    response = client.post(
        f"{API}/jobs",
        headers=ADMIN_AUTH,
        json={
            "request_id": str(uuid4()),
            "youtube_video_id": f"stream{index:05d}",
            "title": "Authorized lecture",
            "authorized": True,
        },
    )
    assert response.status_code == 200, response.text
    return StreamJob.model_validate(response.json())


def worker(client: TestClient, worker_id: str = "w1") -> dict[str, str]:
    auth = _register_installation(client)
    _register_worker(client, auth, worker_id)
    return auth


def claim(client: TestClient, auth: dict[str, str], wid: str = "w1") -> StreamJob:
    controller(client).queue(True)
    response = client.post(f"{API}/workers/{wid}/claim", headers=auth)
    assert response.status_code == 200, response.text
    return StreamJob.model_validate(response.json()["job"])


def report(client: TestClient, auth: dict[str, str], job: StreamJob, **fields: object) -> Response:
    return client.post(
        f"{API}/workers/{job.assigned_worker_id}/jobs/{job.id}/reports",
        headers=auth,
        json={"assignment_generation": job.assignment_generation, **fields},
    )


def download(client: TestClient, auth: dict[str, str], job: StreamJob) -> None:
    assert report(client, auth, job, progress={"stage": "downloading"}).status_code == 200
    response = report(
        client, auth, job, result="download_complete", retained_media_id="local-media"
    )
    assert response.status_code == 200, response.text


def control(client: TestClient, job: StreamJob, action: str) -> StreamJob:
    response = client.post(f"{API}/jobs/{job.id}/{action}", headers=ADMIN_AUTH)
    assert response.status_code == 200, response.text
    return StreamJob.model_validate(response.json())


def test_transition_matrix() -> None:
    for source, allowed in TRANSITIONS.items():
        for target in TRANSITIONS:
            if target == source or target in allowed:
                validate_transition(source, target)
            else:
                with pytest.raises(CaptureError):
                    validate_transition(source, target)
    for source, target in zip(STAGES, STAGES[1:], strict=False):
        validate_transition(source, target)


def test_queue_capacity_four_parallel_and_duplicate_claims(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    service.settings.capture_concurrent_limit = 4
    auth = worker(client)
    for i in range(1, 4):
        _register_worker(client, auth, f"w{i + 1}")
    for i in range(5):
        create(client, i)
    assert client.post(f"{API}/workers/w1/claim", headers=auth).json()["reason"] == "queue_paused"
    assert client.put(f"{API}/queue", headers=ADMIN_AUTH, json={"running": True}).status_code == 200
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(
            pool.map(
                lambda wid: client.post(f"{API}/workers/{wid}/claim", headers=auth),
                ["w1", "w2", "w3", "w4"],
            )
        )
    ids = [r.json()["job"]["id"] for r in responses]
    assert len(set(ids)) == 4
    assert client.post(f"{API}/workers/w1/claim", headers=auth).json()["job"]["id"] == ids[0]
    other = worker(client, "other")
    assert (
        client.post(f"{API}/workers/other/claim", headers=other).json()["reason"]
        == "concurrency_limit_reached"
    )
    service.queue(False)
    assert (
        client.post(f"{API}/workers/other/claim", headers=other).json()["reason"] == "queue_paused"
    )
    # Existing assignments remain usable while queue is paused.
    job = service.get(ids[0])
    assert report(client, auth, job).status_code == 200


def test_default_capacity_and_creation_idempotency(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    assert service.settings.capture_concurrent_limit == 1
    job = create(client)
    assert service.create(job.request).id == job.id
    changed = job.request.model_copy(update={"title": "Changed"})
    with pytest.raises(CaptureError):
        service.create(changed)
    with pytest.raises(CaptureError):
        service.create(job.request.model_copy(update={"request_id": uuid4()}))
    auth = worker(client)
    _register_worker(client, auth, "w2")
    claim(client, auth)
    assert (
        client.post(f"{API}/workers/w2/claim", headers=auth).json()["reason"]
        == "concurrency_limit_reached"
    )


def test_separate_progress_and_false_completion(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 409
    assert (
        report(client, auth, job, result="download_complete", retained_media_id="x").status_code
        == 409
    )
    response = report(
        client,
        auth,
        job,
        progress={
            "stage": "downloading",
            "download": {"bytes": 50, "total_bytes": 100},
            "width": 1280,
            "height": 720,
            "stage_elapsed_seconds": 1,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["job"]["progress"]["download"]["percent"] == 50
    assert response.json()["job"]["progress"]["upload"]["percent"] is None
    assert (
        report(client, auth, job, result="download_complete", retained_media_id="media").status_code
        == 200
    )
    assert (
        report(
            client,
            auth,
            job,
            progress={
                "stage": "uploading",
                "download": {"bytes": 100, "total_bytes": 100},
                "upload": {"bytes": 20, "total_bytes": 100},
            },
        ).status_code
        == 200
    )
    assert report(client, auth, job, result="upload_complete").status_code == 409
    assert controller(client).get(job.id).status == "uploading"
    assert report(client, auth, job, progress={"stage": "completed"}).status_code == 422
    # Only the trusted future transfer integration can certify durable receipt.
    service = controller(client)
    received = service.acknowledge_media_receipt(
        job.id,
        job.assigned_installation_id or "",
        "w1",
        job.assignment_generation,
        "durable-receipt",
    )
    assert received.status == "uploaded" and received.lease_expires_at is None
    assert (
        service.acknowledge_media_receipt(
            job.id,
            job.assigned_installation_id or "",
            "w1",
            job.assignment_generation,
            "durable-receipt",
        )
        == received
    )
    assert report(client, auth, job).status_code == 409


def test_pause_resume_cancel_commands_and_stale_ack(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    paused = control(client, job, "pause")
    assert paused.status == "downloaded" and paused.desired_state == "paused"
    assert paused.command and paused.command.acknowledged_at is None
    path = f"{API}/workers/w1/jobs/{job.id}/instructions"
    assert (
        client.get(
            path, headers=auth, params={"assignment_generation": job.assignment_generation}
        ).json()["job"]["command"]["action"]
        == "pause"
    )
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 409
    assert (
        report(client, auth, job, command_id=paused.command.id).json()["job"]["status"] == "paused"
    )
    resumed = control(client, job, "resume")
    assert resumed.command
    assert report(client, auth, job, command_id=paused.command.id).status_code == 409
    assert (
        report(client, auth, job, command_id=resumed.command.id).json()["job"]["status"]
        == "downloaded"
    )
    cancelled = control(client, job, "cancel")
    assert cancelled.assignment_generation > job.assignment_generation
    assert cancelled.command and cancelled.command.acknowledged_at is None
    assert report(client, auth, job).status_code == 409
    assert (
        client.get(
            path, headers=auth, params={"assignment_generation": job.assignment_generation}
        ).json()["job"]["status"]
        == "cancelled"
    )
    assert report(client, auth, job, command_id=cancelled.command.id).status_code == 200
    assert control(client, job, "cancel").status == "cancelled"


def test_bulk_controls_atomic_and_inactive_resume(stream_client: TestClient) -> None:
    client = stream_client
    first, second = create(client), create(client, 1)
    for action in ["start", "pause", "resume"]:
        response = client.post(
            f"{API}/controls",
            headers=ADMIN_AUTH,
            json={
                "job_ids": [first.id, second.id],
                "action": action,
            },
        )
        assert response.status_code == 200, response.text
        assert all(
            j["status"] == ("paused" if action == "pause" else "queued") for j in response.json()
        )
    control(client, second, "cancel")
    assert (
        client.post(
            f"{API}/controls",
            headers=ADMIN_AUTH,
            json={
                "job_ids": [first.id, second.id],
                "action": "pause",
            },
        ).status_code
        == 409
    )
    assert controller(client).get(first.id).status == "queued"


def test_upload_retry_keeps_complete_media_and_budget(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    service.settings.capture_max_retries = 1
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
    now = job.updated_at + 1
    with patch("app.services.stream.time.time", return_value=now):
        result = report(client, auth, job, result="failure", failure_reason="upload_interrupted")
        assert result.status_code == 200, result.text
        assert result.json()["job"]["status"] == "retrying"
        assert result.json()["retry_at"] == now + 5
        assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 409
    with patch("app.services.stream.time.time", return_value=now + 6):
        retry = report(client, auth, job, progress={"stage": "uploading"})
        assert retry.status_code == 200, retry.text
        assert retry.json()["job"]["retained_media_id"] == "local-media"
        failed = report(client, auth, job, result="failure", failure_reason="upload_interrupted")
        assert failed.json()["job"]["status"] == "failed"
    assert client.post(f"{API}/jobs/{job.id}/retry", headers=ADMIN_AUTH).status_code == 409


def test_expired_leases_generations_and_installation_media_affinity(
    stream_client: TestClient,
) -> None:
    client = stream_client
    service = controller(client)
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    service.settings.capture_retry_base_delay_seconds = 0
    with patch("app.services.stream.time.time", return_value=(job.lease_expires_at or 0) + 1):
        service.recover()
        assert report(client, auth, job).status_code == 409
        stranger = worker(client, "other")
        assert client.post(f"{API}/workers/other/claim", headers=stranger).json()["job"] is None
        renewed = claim(client, auth)
        assert renewed.id == job.id and renewed.status == "downloaded"
        assert renewed.assignment_generation > job.assignment_generation
        assert report(client, auth, job, progress={"stage": "downloading"}).status_code == 409


def test_backend_restart_preserves_live_assignment_and_queue(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    settings = controller(client).settings
    with TestClient(create_app(settings)) as restarted:
        assert restarted.get(f"{API}/queue", headers=ADMIN_AUTH).json()["running"]
        response = restarted.post(f"{API}/workers/w1/claim", headers=auth)
        assert response.status_code == 200, response.text
        assert response.json()["job"]["assignment_generation"] == job.assignment_generation
        assert report(restarted, auth, job).status_code == 200


def test_auth_revocation_and_historical_isolation(stream_client: TestClient) -> None:
    client = stream_client
    stream = create(client)
    assert client.get(f"{API}/jobs").status_code == 401
    assert client.post(f"{API}/workers/w1/claim").status_code == 401
    auth = worker(client)
    assert client.get(f"{API}/jobs", headers=auth).status_code == 403
    job = claim(client, auth)
    other = worker(client, "other")
    assert report(client, other, job).status_code == 409
    legacy = client.post(
        "/api/v1/capture/jobs",
        headers=ADMIN_AUTH,
        json={
            "videos": [
                {
                    "youtube_video_id": "canvas00001",
                    "title": "Historical Canvas",
                    "duration": 60,
                }
            ]
        },
    )
    assert legacy.status_code == 200, legacy.text
    legacy_job = legacy.json()["created"][0]
    assert [j["id"] for j in client.get("/api/v1/capture/jobs", headers=ADMIN_AUTH).json()] == [
        legacy_job["id"]
    ]
    assert client.get(f"/api/v1/capture/jobs/{stream.id}", headers=ADMIN_AUTH).status_code == 404
    assert client.get("/api/v1/capture/dashboard/jobs", headers=ADMIN_AUTH).json()["total"] == 1
    assert client.get("/api/v1/capture/admin/workers", headers=ADMIN_AUTH).status_code == 200
    assert client.get("/api/v1/capture/admin/storage", headers=ADMIN_AUTH).status_code == 200
    revoked = client.post(
        f"/api/v1/capture/admin/extensions/{job.assigned_installation_id}/revoke",
        headers=ADMIN_AUTH,
    )
    assert revoked.status_code == 200, revoked.text
    assert report(client, auth, job).status_code == 401
    service = controller(client)
    service.recover()
    assert service.get(job.id).assignment_generation > job.assignment_generation
    assert (
        client.get(f"/api/v1/capture/jobs/{legacy_job['id']}", headers=ADMIN_AUTH).json()
        == legacy_job
    )


@pytest.mark.parametrize(
    "payload",
    [
        {"bytes": 1, "percent": 10},
        {"bytes": 20, "total_bytes": 10},
        {"bytes": 2, "total_bytes": 10, "percent": 30},
        {"bytes_per_second": float("inf")},
    ],
)
def test_invalid_measurements(payload: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        TransferProgress.model_validate(payload)


def test_unknown_measurements_and_progress_write_throttling(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    now = job.updated_at + 1
    with patch("app.services.stream.time.time", return_value=now):
        first = report(
            client, auth, job, progress={"stage": "downloading", "download": {"bytes": 10}}
        )
        assert first.status_code == 200
        assert first.json()["job"]["progress"]["estimated_remaining_seconds"] is None
        assert (
            report(
                client, auth, job, progress={"stage": "downloading", "download": {"bytes": 20}}
            ).status_code
            == 200
        )
        assert controller(client).get(job.id).progress_saved_at == now
        progress = controller(client).get(job.id).progress
        assert progress and progress.download.bytes == 10
    with patch("app.services.stream.time.time", return_value=now + 3):
        assert (
            report(
                client, auth, job, progress={"stage": "downloading", "download": {"bytes": 30}}
            ).status_code
            == 200
        )
        progress = controller(client).get(job.id).progress
        assert progress and progress.download.bytes == 30
        assert (
            report(
                client, auth, job, progress={"stage": "downloading", "download": {"bytes": 5}}
            ).status_code
            == 409
        )


def test_unacknowledged_pause_expiry_can_resume(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    paused = control(client, job, "pause")
    assert paused.command
    with patch("app.services.stream.time.time", return_value=(job.lease_expires_at or 0) + 1):
        service = controller(client)
        service.recover()
        expired = service.get(job.id)
        assert expired.status == "paused"
        assert expired.command and expired.command.invalidated_at is not None
        assert report(client, auth, job, command_id=paused.command.id).status_code == 409
        resumed = control(client, job, "resume")
        assert resumed.status == "queued"
        assert claim(client, auth).assignment_generation > job.assignment_generation


def test_intervention_resume_and_permanent_failure_retry(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    failed = report(client, auth, job, result="failure", failure_reason="auth_required")
    assert failed.json()["job"]["status"] == "awaiting_user_action"
    assert failed.json()["next_stage"] is None
    control(client, job, "resume")
    renewed = claim(client, auth)
    assert renewed.assignment_generation > job.assignment_generation
    assert report(client, auth, job).status_code == 409
    permanent = report(client, auth, renewed, result="failure", failure_reason="video_unavailable")
    assert permanent.json()["job"]["status"] == "failed"
    # Explicit retry can revisit a permanent failure, without resetting its failure budget.
    retried = control(client, renewed, "retry")
    assert retried.status == "retrying" and retried.retry_count == 2
    assert retried.next_retry_at is not None
    with patch("app.services.stream.time.time", return_value=retried.next_retry_at + 1):
        assert claim(client, auth).id == job.id


def test_incomplete_download_resume_starts_from_zero(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    assert (
        report(
            client,
            auth,
            job,
            progress={
                "stage": "downloading",
                "download": {"bytes": 100},
            },
        ).status_code
        == 200
    )
    paused = control(client, job, "pause")
    assert paused.command
    assert report(client, auth, job, command_id=paused.command.id).status_code == 200
    resumed = control(client, job, "resume")
    assert resumed.command
    assert report(client, auth, job, command_id=resumed.command.id).status_code == 200
    assert (
        report(
            client,
            auth,
            job,
            progress={
                "stage": "downloading",
                "download": {"bytes": 0},
            },
        ).status_code
        == 200
    )


def test_receipt_pause_resume_never_reassigns_extension(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
    service = controller(client)
    received = service.acknowledge_media_receipt(
        job.id, job.assigned_installation_id or "", "w1", job.assignment_generation, "receipt"
    )
    assert control(client, received, "pause").status == "paused"
    assert control(client, received, "resume").status == "uploaded"
    assert client.post(f"{API}/workers/w1/claim", headers=auth).json()["job"] is None
    assert control(client, received, "cancel").status == "cancelled"


def test_additive_migration_preserves_history_and_verified_backup(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import sqlite3

    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    database = tmp_path / "database" / "app.db"
    monkeypatch.setenv("DATABASE_PATH", str(database))
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(config, "a2f3b4c5d6e7")
    with sqlite3.connect(database) as connection:
        connection.execute(
            "INSERT INTO capture_jobs (id, status, assignment_generation, created_at, updated_at, "
            "payload) VALUES ('history', 'completed', 1, 1, 2, '{\"pdf_size\":123}')"
        )
        connection.execute(
            "INSERT INTO capture_frames (job_id, timestamp, payload) VALUES ('history', 0, '{}')"
        )
        connection.commit()
    command.upgrade(config, "head")
    command.check(config)
    with sqlite3.connect(database) as connection:
        assert connection.execute(
            "SELECT status, payload, processing_mode FROM capture_jobs WHERE id='history'"
        ).fetchone() == ("completed", '{"pdf_size":123}', "canvas")
        assert connection.execute("SELECT count(*) FROM capture_frames").fetchone() == (1,)
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    backups = list((database.parent / "backups").glob("app.*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as connection:
        assert connection.execute("SELECT payload FROM capture_jobs").fetchone() == (
            '{"pdf_size":123}',
        )
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_pending_resume_expiry_does_not_block_reassignment(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    service.settings.capture_retry_base_delay_seconds = 0
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    paused = control(client, job, "pause")
    assert paused.command
    assert report(client, auth, job, command_id=paused.command.id).status_code == 200
    resumed = control(client, job, "resume")
    assert resumed.command
    with patch("app.services.stream.time.time", return_value=(resumed.lease_expires_at or 0) + 1):
        renewed = claim(client, auth)
        assert renewed.assignment_generation > job.assignment_generation
        assert renewed.command and renewed.command.invalidated_at is not None
        assert report(client, auth, renewed, command_id=resumed.command.id).status_code == 409
        progress = report(client, auth, renewed, progress={"stage": "downloading"})
        assert progress.status_code == 200, progress.text
        assert progress.json()["next_stage"] == "downloading"


def test_downloaded_heartbeat_waits_without_upload_or_reacquisition(
    stream_client: TestClient,
) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    for _ in range(3):
        response = report(client, auth, job)
        assert response.status_code == 200
        payload = response.json()
        assert payload["job"]["status"] == "downloaded"
        assert payload["job"]["retained_media_id"] == "local-media"
        assert payload["job"]["receipt_id"] is None
        assert payload["next_stage"] == "uploading"
        assert client.post(f"{API}/workers/w1/claim", headers=auth).json()["job"]["id"] == job.id
    assert report(client, auth, job, progress={"stage": "preparing"}).status_code == 409


def test_missing_media_after_restart_uses_backend_backoff(stream_client: TestClient) -> None:
    client = stream_client
    create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    response = report(client, auth, job, result="media_missing")
    assert response.status_code == 200
    payload = response.json()
    assert payload["job"]["status"] == "retrying"
    assert payload["job"]["retained_media_id"] is None
    assert payload["retry_at"] is not None
    assert payload["next_stage"] is None
    assert report(client, auth, job, progress={"stage": "preparing"}).status_code == 409
