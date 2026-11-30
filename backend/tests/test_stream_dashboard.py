"""UI contract regressions use isolated jobs and synthetic metadata only."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr
from test_capture_orchestration import ADMIN_AUTH, ADMIN_TOKEN
from test_stream_orchestration import create, worker

from app.domain.stream import STAGES
from app.domain.videos import LivestreamStatus
from app.services.stream_dashboard import StreamDashboard


@pytest.fixture
def stream_client(migrated_client: TestClient) -> Iterator[TestClient]:
    app = cast(FastAPI, migrated_client.app)
    app.state.settings.capture_enabled = True
    app.state.settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def test_queue_bulk_duplicates_exclusions_and_recapture(stream_client: TestClient) -> None:
    app = cast(FastAPI, stream_client.app)
    ids = []
    for index in range(2):
        video, _ = app.state.capture_service.videos.create_or_skip(
            channel_id=None,
            youtube_video_id=f"fixture{index:04d}",
            title=f"Lecture {index}",
            description="",
            video_url=f"https://www.youtube.com/watch?v=fixture{index:04d}",
            thumbnail_url=None,
            duration_seconds=121,
            published_at=datetime.now(UTC),
            livestream_status=LivestreamStatus.NONE,
            discovered_at=datetime.now(UTC),
            is_excluded=bool(index),
            excluded_keywords=["excluded"] if index else [],
        )
        ids.append(video.id)
    request = {"videos": [{"video_db_id": i} for i in ids]}
    response = stream_client.post(
        "/api/v1/stream/dashboard/queue", json=request, headers=ADMIN_AUTH
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body["created"]) == len(body["skipped"]) == 1
    job_id = body["created"][0]["id"]
    assert body["skipped"][0]["reason"] == "excluded_by_keyword"
    assert (
        stream_client.get(
            f"/api/v1/stream/dashboard/jobs?video_ids={ids[0]}", headers=ADMIN_AUTH
        ).json()["items"][0]["video_db_id"]
        == ids[0]
    )
    assert (
        stream_client.post(
            "/api/v1/stream/dashboard/queue", json=request, headers=ADMIN_AUTH
        ).json()["created"]
        == []
    )
    controller = app.state.stream_service
    with controller.repository.stream_transaction() as tx:
        job = tx.stream_job(job_id)
        job.status = "completed"
        job.pdf_size = 100
        tx.save_stream(job)
    assert (
        stream_client.post(
            "/api/v1/stream/dashboard/queue", json=request, headers=ADMIN_AUTH
        ).json()["created"]
        == []
    )
    response = stream_client.post(
        "/api/v1/stream/dashboard/queue", json={**request, "regenerate": True}, headers=ADMIN_AUTH
    )
    assert len(response.json()["created"]) == 1
    assert response.json()["created"][0]["id"] != job_id
    assert controller.get(job_id).status == "completed"
    video_page = stream_client.get("/api/v1/videos", headers=ADMIN_AUTH).json()
    assert next(v for v in video_page["items"] if v["id"] == ids[0])["pdf_job_id"] == job_id
    # Pre-9.5 stream payloads lack video_db_id, but retain their indexed library link.
    from app.infrastructure.capture_models import CaptureJobRecord

    with controller.repository.stream_transaction() as tx:
        old = tx.stream_job(job_id)
        old.video_db_id = None
        tx.save_stream(old)
        row = tx.session.get(CaptureJobRecord, job_id)
        assert row is not None and row.video_id == ids[0]


def test_atomic_queue_and_lifecycle_projection(stream_client: TestClient) -> None:
    app = cast(FastAPI, stream_client.app)
    from app.domain.capture import CreateCaptureJobsRequest

    dashboard = StreamDashboard(app.state.stream_service, app.state.capture_service)
    request = CreateCaptureJobsRequest.model_validate(
        {"videos": [{"youtube_video_id": "fixture0003", "title": "Lecture", "duration": 121}]}
    )
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: dashboard.queue(request), range(2)))
    assert sum(len(r.created) for r in results) == 1
    job_id = next(r.created[0].id for r in results if r.created)
    for status in (*STAGES, "paused", "cancelled", "failed", "awaiting_user_action", "retrying"):
        with app.state.stream_service.repository.stream_transaction() as tx:
            job = tx.stream_job(job_id)
            job.status = status
            tx.save_stream(job)
        response = stream_client.get(
            f"/api/v1/stream/dashboard/jobs?status={status}", headers=ADMIN_AUTH
        )
        assert response.status_code == 200
        assert response.json()["items"][0]["status"] == status
        assert response.json()["items"][0]["progress"] is None


def test_overview_and_persistent_capacity(stream_client: TestClient) -> None:
    worker(stream_client)
    create(stream_client)
    response = stream_client.get("/api/v1/stream/dashboard/overview", headers=ADMIN_AUTH)
    assert response.status_code == 200, response.text
    assert response.json()["workers"][0]["worker_id"] == "w1"
    app = cast(FastAPI, stream_client.app)
    capture = app.state.capture_service
    capture.processing_max = 4
    response = stream_client.put(
        "/api/v1/capture/admin/settings",
        headers=ADMIN_AUTH,
        json={"concurrent_videos": 2, "interval_seconds": 30, "processing_jobs": 3},
    )
    assert response.status_code == 200, response.text
    assert response.json()["processing_jobs"] == 3
    capture.settings.stream_processing_limit = 1
    capture.load_dashboard_settings()
    assert capture.settings.stream_processing_limit == 3
    assert capture.settings.capture_concurrent_limit == 2
    capture.processing_max = 1
    capture.load_dashboard_settings()
    assert capture.settings.stream_processing_limit == 1
    assert (
        stream_client.put(
            "/api/v1/capture/admin/settings",
            headers=ADMIN_AUTH,
            json={"concurrent_videos": 2, "interval_seconds": 30, "processing_jobs": 2},
        ).status_code
        == 422
    )
    for path in ("jobs", "overview"):
        assert stream_client.get(f"/api/v1/stream/dashboard/{path}").status_code == 401
    assert (
        stream_client.post("/api/v1/stream/dashboard/queue", json={"videos": []}).status_code == 401
    )


def test_cookie_queue_requires_csrf_and_old_settings_keep_processing_default(
    stream_client: TestClient,
) -> None:
    client = stream_client
    app = cast(FastAPI, client.app)
    capture = app.state.capture_service
    capture.processing_max = 4
    capture.settings.stream_processing_limit = 3
    assert (
        client.post("/api/v1/capture/admin/session", json={"token": ADMIN_TOKEN}).status_code == 200
    )
    payload = {"videos": [{"youtube_video_id": "fixture0004", "title": "Lecture", "duration": 121}]}
    assert client.post("/api/v1/stream/dashboard/queue", json=payload).status_code == 403
    response = client.post(
        "/api/v1/stream/dashboard/queue", json=payload, headers={"X-CSRF-Protection": "1"}
    )
    assert response.status_code == 200
    original = response.json()["created"][0]
    assert original["request"]["interval_seconds"] == 60
    response = client.put(
        "/api/v1/capture/admin/settings",
        json={"concurrent_videos": 1, "interval_seconds": 30},
        headers={"X-CSRF-Protection": "1"},
    )
    assert response.status_code == 200
    assert response.json()["processing_jobs"] == 3
    assert app.state.stream_service.get(original["id"]).request.interval_seconds == 60
