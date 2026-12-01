"""Offline maintenance must block new work without losing queue preferences or sources."""

import time
from uuid import uuid4

import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient

from app.domain.stream import StreamCreate, StreamJob
from app.infrastructure.deployment_maintenance import idle
from app.repositories.maintenance import maintenance_active, set_maintenance
from app.repositories.stream import StreamRepository


def repository(client: TestClient) -> StreamRepository:
    return StreamRepository(client.app.state.sessions)  # type: ignore[attr-defined]


@pytest.mark.parametrize("running", [False, True])
def test_gate_preserves_queue_and_blocks_admin_mutations(
    migrated_client: TestClient, running: bool
) -> None:
    client = migrated_client
    repo = repository(client)
    headers = admin_headers(client)
    client.app.state.settings.capture_enabled = True  # type: ignore[attr-defined]
    with repo.stream_transaction() as tx:
        tx.set_queue_running(running)
        set_maintenance(tx.session, True)
    assert (
        client.put("/api/v1/stream/queue", json={"running": True}, headers=headers).status_code
        == 503
    )
    assert client.put("/api/v1/stream/queue", json={"running": True}).status_code == 401
    assert client.get("/api/v1/stream/queue", headers=headers).json() == {"running": False}
    assert (
        client.post(
            "/api/v1/capture/admin/session", json={"token": headers["Authorization"][7:]}
        ).status_code
        == 200
    )
    assert idle(repo)
    with repo.stream_transaction() as tx:
        assert maintenance_active(tx.session)
        set_maintenance(tx.session, False)
    assert client.get("/api/v1/stream/queue", headers=headers).json() == {"running": running}


@pytest.mark.parametrize(
    "status,receipt,cleaned,expected",
    [
        ("queued", None, False, True),
        ("uploading", None, False, False),
        ("extracting", "receipt", False, False),
        ("retrying", "receipt", False, False),
        ("completed", "receipt", False, False),
        ("completed", "receipt", True, True),
        ("paused", "receipt", False, True),
        ("failed", "receipt", False, True),
    ],
)
def test_drain_conservatively_waits_for_processing_and_cleanup(
    migrated_client: TestClient, status: str, receipt: str | None, cleaned: bool, expected: bool
) -> None:
    repo = repository(migrated_client)
    now = time.time()
    job = StreamJob.model_validate(
        {
            "id": str(uuid4()),
            "request": StreamCreate(
                request_id=uuid4(),
                youtube_video_id="abcdefghijk",
                title="Synthetic",
                authorized=True,
            ),
            "created_at": now,
            "updated_at": now,
            "status": status,
            "receipt_id": receipt,
            "video_cleaned": cleaned,
        }
    )
    with repo.stream_transaction() as tx:
        tx.save_stream(job)
        set_maintenance(tx.session, True)
    assert idle(repo) is expected
    with repo.stream_transaction() as tx:
        job.lease_expires_at = now + 60
        tx.save_stream(job)
    assert not idle(repo)


def test_drain_refuses_missing_gate(migrated_client: TestClient) -> None:
    with pytest.raises(ValueError, match="Maintenance gate"):
        idle(repository(migrated_client))
