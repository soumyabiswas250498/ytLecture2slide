"""Phase 8.2B tests: backend-controlled capture orchestration, workers, leases, and recovery."""

from __future__ import annotations

import time
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pymupdf
import pytest
from auth_helpers import admin_headers
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.domain.capture import (
    CAPTURE_INTERVAL,
    CaptureError,
    generate_schedule,
    validate_job_transition,
)
from app.domain.videos import LivestreamStatus
from app.repositories.videos import VideoRepository

API = "/api/v1/capture"
ADMIN_TOKEN = "test-only-admin-token-with-32-characters"
ADMIN_AUTH = {"Authorization": f"Bearer {ADMIN_TOKEN}"}


@pytest.fixture
def orch_client(migrated_client: TestClient) -> Iterator[TestClient]:
    settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    settings.capture_admin_token = SecretStr(ADMIN_TOKEN)
    yield migrated_client


def _wait_for_pdf(client: TestClient, job_id: str, timeout: float = 5.0) -> dict[str, object]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        job = client.get(f"{API}/jobs/{job_id}", headers=ADMIN_AUTH).json()
        if job["status"] != "generating_pdf":
            return dict(job)
        time.sleep(0.02)
    raise AssertionError(f"Timed out waiting for PDF generation on job {job_id}")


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


def _register_worker(client: TestClient, auth: dict[str, str], worker_id: str) -> None:
    resp = client.post(f"{API}/workers/register", json={"worker_id": worker_id}, headers=auth)
    assert resp.status_code == 200, resp.text


def _make_jpeg(
    width: int = 1280, height: int = 720, color: tuple[int, int, int] = (20, 40, 80)
) -> bytes:
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, width, height), False)
    pixmap.set_rect(pixmap.irect, color)
    return bytes(pixmap.tobytes("jpeg", jpg_quality=85))


def _seed_video(client: TestClient, yt_id: str, title: str, duration: int = 185) -> int:
    ch_resp = client.post(
        "/api/v1/channels",
        headers=admin_headers(client),
        json={
            "name": "Test Channel",
            "channel_url": f"https://www.youtube.com/@test-{uuid4().hex[:6]}",
            "search_keyword": "IDO",
            "is_active": True,
        },
    )
    assert ch_resp.status_code == 201, ch_resp.text
    channel_id = ch_resp.json()["id"]
    sessions = client.app.state.sessions  # type: ignore[attr-defined]
    vid_repo = VideoRepository(sessions)
    entity, _ = vid_repo.create_or_skip(
        channel_id=channel_id,
        youtube_video_id=yt_id,
        title=title,
        description="Lecture",
        video_url=f"https://www.youtube.com/watch?v={yt_id}",
        thumbnail_url=None,
        duration_seconds=duration,
        published_at=datetime.now(UTC),
        livestream_status=LivestreamStatus.NONE,
        discovered_at=datetime.now(UTC),
    )
    return entity.id


def test_schedule_generation_and_state_transitions() -> None:
    assert generate_schedule(185, CAPTURE_INTERVAL) == [0, 60, 120, 180]
    assert generate_schedule(180, 60) == [0, 60, 120]
    assert generate_schedule(65, 30) == [0, 30, 60]
    for ts in generate_schedule(185, 60):
        assert 0 <= ts < 185

    validate_job_transition("queued", "assigned")
    validate_job_transition("assigned", "capturing")
    validate_job_transition("capturing", "generating_pdf")
    validate_job_transition("generating_pdf", "completed")
    with pytest.raises(CaptureError):
        validate_job_transition("cancelled", "queued")
    with pytest.raises(CaptureError):
        validate_job_transition("completed", "queued")


def test_alembic_drops_obsolete_apscheduler_and_tmp_tables_and_passes_check(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Verify e1a2b3c4d5e6 cleans legacy APScheduler/tmp tables and passes alembic check."""
    import sqlite3

    from alembic import command
    from alembic.config import Config

    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "database" / "app.db"))

    alembic_cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(alembic_cfg, "d9e2f3a4b5c6")

    db_path = tmp_path / "database" / "app.db"
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "CREATE TABLE apscheduler_jobs ("
            "id VARCHAR(191) NOT NULL PRIMARY KEY, "
            "next_run_time FLOAT, "
            "job_state BLOB NOT NULL)"
        )
        conn.execute(
            "CREATE INDEX ix_apscheduler_jobs_next_run_time ON apscheduler_jobs (next_run_time)"
        )
        conn.execute(
            "INSERT INTO apscheduler_jobs (id, next_run_time, job_state) "
            "VALUES ('daily_pipeline_run', 1795901400.0, X'00')"
        )
        conn.execute("CREATE TABLE _alembic_tmp_videos (id INTEGER PRIMARY KEY)")
        conn.commit()

    command.upgrade(alembic_cfg, "head")
    command.check(alembic_cfg)

    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
    assert "apscheduler_jobs" not in tables
    assert "_alembic_tmp_videos" not in tables
    assert list((tmp_path / "database" / "backups").glob("app.*.db"))
