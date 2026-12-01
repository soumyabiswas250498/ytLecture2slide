"""Readiness scheduling uses persisted deadlines, never live external services."""

import time
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from test_capture_orchestration import ADMIN_AUTH
from test_stream_orchestration import claim, control, controller, create, download, report, worker
from test_stream_orchestration import stream_client as stream_client

from app.domain.stream import StreamJob
from app.domain.stream_readiness import READINESS_LABELS, READINESS_REASONS
from app.services.stream import StreamService


def defer(client: TestClient, auth: dict[str, str], job: StreamJob, reason: str) -> StreamJob:
    response = report(client, auth, job, result="failure", failure_reason=reason)
    assert response.status_code == 200, response.text
    return StreamJob.model_validate(response.json()["job"])


@pytest.mark.parametrize("reason", sorted(READINESS_REASONS))
def test_defer_releases_worker_without_consuming_retry_budget(
    stream_client: TestClient, reason: str
) -> None:
    client = stream_client
    service = controller(client)
    create(client)
    auth = worker(client)
    assigned = claim(client, auth)
    now = time.time()
    with patch("app.services.stream.time.time", return_value=now):
        waiting = defer(client, auth, assigned, reason)
        assert waiting.status == "retrying"
        assert waiting.retry_count == 0
        assert waiting.readiness_check_count == 1
        assert waiting.next_retry_at == now + 300
        assert waiting.readiness_deadline_at == now + 43200
        assert waiting.lease_expires_at is None
        # Stale generations cannot report after the assignment was released.
        assert (
            report(client, auth, assigned, result="failure", failure_reason=reason).status_code
            == 409
        )
        dashboard = client.get("/api/v1/stream/dashboard/jobs", headers=ADMIN_AUTH).json()
        assert dashboard["items"][0]["waiting_reason"] == READINESS_LABELS[reason]
        other = create(client, 1)
        assert claim(client, auth).id == other.id
    events = service.repository.events(waiting.id, 0, 100).items
    assert any(event.message == f"Failure: {reason}" for event in events)


def test_persistent_backoff_deadline_and_manual_retry(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    create(client)
    auth = worker(client)
    assigned = claim(client, auth)
    clock = time.time()
    with patch("app.services.stream.time.time", side_effect=lambda: clock):
        waiting = defer(client, auth, assigned, "recording_processing")
        deadline = waiting.readiness_deadline_at
        assert deadline is not None
        for delay in [600, 1200, 1800, 1800]:
            assert waiting.next_retry_at is not None
            clock = waiting.next_retry_at
            assigned = claim(client, auth)
            waiting = defer(client, auth, assigned, "duration_unavailable")
            assert waiting.next_retry_at == min(clock + delay, deadline)
            assert waiting.retry_count == 0
            assert waiting.readiness_deadline_at == deadline
            # A new service reads the same persisted waiting state.
            restarted = StreamService(service.repository, service.settings)
            assert restarted.get(waiting.id).readiness_check_count == waiting.readiness_check_count
        clock = deadline - 1
        expired = claim(client, auth)
        waiting = defer(client, auth, expired, "duration_unavailable")
        assert waiting.next_retry_at == deadline
        clock = deadline
        waiting = service.get(waiting.id)
        assert waiting.status == "failed"
        assert waiting.failure_reason == "readiness_wait_expired"
        assert waiting.next_retry_at is None
        assert waiting.retry_count == 0
        retried = control(client, waiting, "retry")
        assert retried.readiness_wait_started_at is None
        assert retried.readiness_deadline_at is None
        assert retried.readiness_check_count == 0
        assert retried.retry_count == 0
        assert retried.next_retry_at is not None
        clock = retried.next_retry_at
        waiting = defer(client, auth, claim(client, auth), "video_live")
        assert waiting.readiness_wait_started_at == clock
        assert waiting.readiness_deadline_at == clock + 43200


def test_pause_resume_preserves_window_and_cancel_prevents_checks(
    stream_client: TestClient,
) -> None:
    client = stream_client
    service = controller(client)
    create(client)
    auth = worker(client)
    assigned = claim(client, auth)
    clock = time.time()
    with patch("app.services.stream.time.time", side_effect=lambda: clock):
        waiting = defer(client, auth, assigned, "video_live")
        paused = control(client, waiting, "pause")
        assert paused.status == "paused"
        assert waiting.readiness_deadline_at is not None
        clock = waiting.readiness_deadline_at + 1
        assert service.get(waiting.id).status == "paused"
        resumed = control(client, paused, "resume")
        assert resumed.readiness_deadline_at == waiting.readiness_deadline_at
        assert service.get(waiting.id).failure_reason == "readiness_wait_expired"
        cancelled = control(client, service.get(waiting.id), "cancel")
        clock += 50000
        assert service.get(cancelled.id).status == "cancelled"


def test_ready_download_clears_waiting_and_normal_failures_keep_budget(
    stream_client: TestClient,
) -> None:
    client = stream_client
    service = controller(client)
    create(client)
    auth = worker(client)
    assigned = claim(client, auth)
    clock = time.time()
    with patch("app.services.stream.time.time", side_effect=lambda: clock):
        waiting = defer(client, auth, assigned, "duration_unavailable")
        assert waiting.next_retry_at is not None
        clock = waiting.next_retry_at
        assigned = claim(client, auth)
        download(client, auth, assigned)
        ready = service.get(assigned.id)
        assert ready.status == "downloaded"
        assert ready.readiness_wait_started_at is None
        assert ready.readiness_deadline_at is None
        assert ready.next_retry_at is None
        assert ready.failure_reason is None
        failed = defer(client, auth, ready, "upload_interrupted")
        assert failed.retry_count == 1
        assert failed.readiness_check_count == 0


def test_older_job_payloads_default_to_no_readiness_wait(stream_client: TestClient) -> None:
    payload = create(stream_client).model_dump()
    for name in ["readiness_wait_started_at", "readiness_deadline_at", "readiness_check_count"]:
        payload.pop(name)
    job = StreamJob.model_validate(payload)
    assert job.readiness_wait_started_at is None
    assert job.readiness_deadline_at is None
    assert job.readiness_check_count == 0


@pytest.mark.parametrize("value", [0.0, -1.0, float("inf"), float("nan")])
def test_invalid_readiness_configuration_rejected(value: float) -> None:
    from pydantic import ValidationError

    from app.core.config import Settings

    with pytest.raises(ValidationError):
        Settings(stream_readiness_window_seconds=value)


def test_readiness_configuration_rejects_maximum_below_initial_delay() -> None:
    from pydantic import ValidationError

    from app.core.config import Settings

    with pytest.raises(ValidationError, match="Readiness maximum delay"):
        Settings(stream_readiness_base_delay_seconds=600, stream_readiness_max_delay_seconds=300)


def test_cancel_waiting_job_never_reclaims_it(stream_client: TestClient) -> None:
    client = stream_client
    service = controller(client)
    create(client)
    auth = worker(client)
    assigned = claim(client, auth)
    clock = time.time()
    with patch("app.services.stream.time.time", side_effect=lambda: clock):
        waiting = defer(client, auth, assigned, "video_upcoming")
        cancelled = control(client, waiting, "cancel")
        assert waiting.readiness_deadline_at is not None
        clock = waiting.readiness_deadline_at + 1
        assert service.get(cancelled.id).status == "cancelled"
        response = client.post("/api/v1/stream/workers/w1/claim", headers=auth)
        assert response.json()["job"] is None
