"""Persistent lifecycle and availability regressions; no live media acquisition."""

import time
from pathlib import Path
from typing import cast
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from test_capture_orchestration import ADMIN_AUTH
from test_stream_orchestration import (
    claim,
    controller,
    create,
    download,
    report,
    stream_client,
    worker,
)

from app.domain.stream import StreamCreate, StreamJob
from app.infrastructure.capture_models import (
    CaptureInstallationRecord,
    CaptureJobRecord,
    StreamAvailabilityRecord,
    StreamEventRecord,
)
from app.repositories.stream import StreamRepository

__all__ = ["stream_client"]


def test_history_restart_pagination_commands_and_preserved_failures(
    stream_client: TestClient,
) -> None:
    client = stream_client
    service = controller(client)
    job = create(client)
    auth = worker(client)
    job = claim(client, auth)
    download(client, auth, job)
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
    assert (
        report(client, auth, job, result="failure", failure_reason="upload_interrupted").status_code
        == 200
    )
    with service.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        assert current.retry_count == 1
        current.next_retry_at = 0
        tx.save_stream(current)
    assert report(client, auth, job, progress={"stage": "uploading"}).status_code == 200
    page = client.get("/api/v1/stream/dashboard/jobs", headers=ADMIN_AUTH).json()["items"][0]
    assert page["active_error"] is None
    assert page["failure_reason"] == "upload_interrupted"
    assert page["retry_count"] == 1
    client.post(f"/api/v1/stream/jobs/{job.id}/pause", headers=ADMIN_AUTH)
    repository = StreamRepository(service.repository.sessions)
    first = repository.events(job.id, 0, 2)
    assert len(first.items) == 2 and first.next_cursor is not None
    collected = first.items[:]
    cursor: int | None = first.next_cursor
    while cursor is not None:
        page_events = repository.events(job.id, cursor, 2)
        collected.extend(page_events.items)
        cursor = page_events.next_cursor
    messages = [e.message for e in collected]
    assert messages[0] == "Job created"
    assert "Download completed; complete media retained" in messages
    assert messages.count("Upload started") == 2
    assert "Failure: upload_interrupted" in messages
    assert "Command requested: pause" in messages
    assert [e.id for e in collected] == sorted({e.id for e in collected})
    count = len(collected)
    with service.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        for _ in range(5):
            current.updated_at = time.time()
            tx.save_stream(current)
    assert len(repository.events(job.id, 0, 200).items) == count


def test_no_backfill_safe_errors_and_recapture_history(stream_client: TestClient) -> None:
    service = controller(stream_client)
    job = create(stream_client)
    with service.repository.stream_transaction() as tx:
        tx.session.execute(delete(StreamEventRecord))
        old = tx.stream_job(job.id)
        old.updated_at += 1
        tx.save_stream(old)
    assert service.repository.events(job.id, 0, 100).items == []
    with service.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        current.status = "failed"
        current.failure_reason = "https://media.invalid/?token=secret Cookie: private"
        current.retry_count += 1
        tx.save_stream(current)
    new = service.create(
        StreamCreate(
            request_id=uuid4(),
            youtube_video_id=job.request.youtube_video_id,
            title="Recapture",
            authorized=True,
        )
    )
    events = service.repository.events(new.id, 0, 100).items
    assert {e.job_id for e in events} == {job.id, new.id}
    assert all("secret" not in e.message and "https" not in e.message for e in events)
    assert events[-1].message == "Job created"
    assert stream_client.get(f"/api/v1/stream/jobs/{new.id}/logs").status_code == 401


def test_waiting_reasons_expiry_and_revocation(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    job = create(client)
    auth = worker(client)
    payload = {
        "selected_workers": 4,
        "effective_capacity": 4,
        "active_workers": 0,
        "enabled": False,
    }

    def reason() -> str:
        return cast(
            str,
            client.get("/api/v1/stream/dashboard/jobs", headers=ADMIN_AUTH).json()["items"][0][
                "waiting_reason"
            ],
        )

    assert reason() == "Queue paused"
    service.queue(True)
    assert reason() == "Waiting for extension connection"
    assert client.put("/api/v1/stream/availability", headers=auth, json=payload).status_code == 200
    assert reason() == "Waiting for workers to start"
    payload["enabled"] = True
    client.put("/api/v1/stream/availability", headers=auth, json=payload)
    assert reason() == "Waiting for available worker"
    with service.repository.stream_transaction() as tx:
        availability = tx.session.scalar(select(StreamAvailabilityRecord))
        assert availability and availability.effective_capacity == 1
        availability.heartbeat_at -= service.settings.capture_lease_timeout_seconds + 1
    assert reason() == "Waiting for extension connection"
    assert client.put("/api/v1/stream/availability", json=payload).status_code == 401
    client.put("/api/v1/stream/availability", headers=auth, json=payload)
    assert reason() == "Waiting for available worker"
    with service.repository.stream_transaction() as tx:
        installation = tx.session.scalar(select(CaptureInstallationRecord))
        assert installation
        installation.status = "revoked"
    assert reason() == "Waiting for extension connection"
    assert client.put("/api/v1/stream/availability", headers=auth, json=payload).status_code == 401
    with service.repository.stream_transaction() as tx:
        current = tx.stream_job(job.id)
        current.status = "retrying"
        current.failure_reason = "worker_disconnected"
        current.next_retry_at = time.time() + 100
        tx.save_stream(current)
    assert reason() == "Waiting for retry"
    with patch("app.repositories.stream_dashboard.time.time", return_value=time.time() + 200):
        assert reason() == "Waiting for worker recovery"
    app = cast(FastAPI, client.app)
    with app.state.stream_service.repository.stream_transaction() as tx:
        record = tx.session.get(CaptureJobRecord, job.id)
        assert (
            record
            and StreamJob.model_validate_json(record.payload).failure_reason
            == "worker_disconnected"
        )


def test_additive_migration_backs_up_and_preserves_older_payloads(
    tmp_path: "Path", monkeypatch: "pytest.MonkeyPatch"
) -> None:
    import sqlite3
    from contextlib import closing

    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    database = tmp_path / "database" / "app.db"
    monkeypatch.setenv("DATABASE_PATH", str(database))
    config = Config("alembic.ini")
    command.upgrade(config, "f9a1b2c3d4e5")
    old = StreamJob(
        id=str(uuid4()),
        request=StreamCreate(
            request_id=uuid4(),
            youtube_video_id="fixture0001",
            title="Historical",
            authorized=True,
        ),
        created_at=1,
        updated_at=2,
        status="failed",
        retry_count=3,
        failure_reason="download_network_error",
    )
    payload = old.model_dump_json()
    with closing(sqlite3.connect(database)) as connection:
        connection.execute(
            "INSERT INTO capture_jobs (id, processing_mode, status, payload) VALUES (?, ?, ?, ?)",
            (old.id, "stream", "failed", payload),
        )
        connection.commit()
    command.upgrade(config, "head")
    with closing(sqlite3.connect(database)) as connection:
        assert connection.execute(
            "SELECT payload FROM capture_jobs WHERE id=?", (old.id,)
        ).fetchone() == (payload,)
        assert connection.execute("SELECT count(*) FROM stream_events").fetchone() == (0,)
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    backups = list((database.parent / "backups").glob("*.db"))
    assert len(backups) == 1
    with closing(sqlite3.connect(backups[0])) as connection:
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert connection.execute(
            "SELECT payload FROM capture_jobs WHERE id=?", (old.id,)
        ).fetchone() == (payload,)
