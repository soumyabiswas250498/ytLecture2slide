"""Regression boundaries for retiring legacy execution without discarding data."""

import sqlite3
from pathlib import Path
from unittest.mock import patch

import pytest
from alembic import command
from alembic.config import Config
from auth_helpers import admin_headers
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import Settings
from app.infrastructure.database_backup import backup_database
from app.main import create_app


def test_startup_preserves_historical_media_and_never_starts_legacy_workers(
    migrated_client: TestClient,
) -> None:
    settings: Settings = migrated_client.app.state.settings  # type: ignore[attr-defined]
    paths = [
        settings.storage_dir / "jobs" / name / "retained" for name in ["videos", "frames", "slides"]
    ]
    for path in paths:
        path.parent.mkdir(parents=True)
        path.write_bytes(b"historical-media")
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/v1/ready").status_code == 200
        for service in [
            "download_service",
            "extraction_service",
            "slide_service",
            "scheduler_service",
            "pipeline_orchestrator",
        ]:
            assert not hasattr(client.app.state, service)  # type: ignore[attr-defined]
    assert all(path.read_bytes() == b"historical-media" for path in paths)


def test_retired_routes_cannot_execute(migrated_client: TestClient) -> None:
    paths = migrated_client.app.openapi()["paths"]  # type: ignore[attr-defined]
    for path in paths:
        assert not any(
            part in path
            for part in [
                "/download/progress",
                "/extraction",
                "/slide-processing",
                "/board-profile",
                "/scheduler",
                "/settings/pipeline",
            ]
        )
    assert set(paths["/api/v1/pipeline/runs"]) == {"get"}
    assert "post" not in paths["/api/v1/videos/{video_id}/pdf"]
    assert "/api/v1/capture/workers/{worker_id}/jobs/{job_id}/screenshots" not in paths
    assert "/api/v1/capture-poc/jobs/{job_id}/screenshots" not in paths


def test_processing_history_is_read_only(migrated_client: TestClient) -> None:
    with migrated_client.app.state.engine.begin() as conn:  # type: ignore[attr-defined]
        conn.execute(
            text("""INSERT INTO pipeline_runs
            (trigger_type, status, current_stage, current_stage_progress, total_videos,
             completed_videos, excluded_videos, skipped_videos, failed_videos, cancelled_videos,
             reprocess_existing, target_video_ids_json, logs_json, created_at, updated_at)
            VALUES ('manual', 'running', 'downloading', 0, 1, 0, 0, 0, 0, 0, 0, '[]', '[]',
                    '2026-11-27 03:00:00', '2026-11-27 03:00:00')""")
        )
    response = migrated_client.get("/api/v1/pipeline/runs", headers=admin_headers(migrated_client))
    assert response.status_code == 200
    run = response.json()["items"][0]
    assert run["status"] == "running"  # Preserve recorded state; it is not a live executor.
    assert run["estimated_remaining_seconds"] is None
    assert (
        migrated_client.post(
            "/api/v1/pipeline/runs", headers=admin_headers(migrated_client), json={}
        ).status_code
        == 405
    )
    assert (
        migrated_client.get(
            f"/api/v1/pipeline/runs/{run['id']}", headers=admin_headers(migrated_client)
        ).json()
        == run
    )
    assert (
        migrated_client.get(
            "/api/v1/pipeline/runs/999999", headers=admin_headers(migrated_client)
        ).status_code
        == 404
    )


def test_database_backup_preserves_committed_wal_content(tmp_path: Path) -> None:
    source = tmp_path / "source.db"
    with sqlite3.connect(source) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("CREATE TABLE records (value TEXT)")
        conn.execute("INSERT INTO records VALUES ('preserved')")
        conn.commit()
        target = backup_database(source)
    with sqlite3.connect(target) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert conn.execute("SELECT value FROM records").fetchone() == ("preserved",)
    assert target.stat().st_mode & 0o777 == 0o600


def test_failed_backup_does_not_publish_a_partial_database(tmp_path: Path) -> None:
    source = tmp_path / "broken.db"
    source.write_bytes(b"invalid database")
    with pytest.raises(sqlite3.DatabaseError):
        backup_database(source)
    assert not list((tmp_path / "backups").iterdir())
    assert source.read_bytes() == b"invalid database"


def test_migration_backs_up_existing_records_and_aborts_on_backup_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = tmp_path / "existing.db"
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path))
    monkeypatch.setenv("DATABASE_PATH", str(source))
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(cfg, "b2c3d4e5f6a7")
    with sqlite3.connect(source) as conn:
        before = conn.execute("SELECT version_num FROM alembic_version").fetchone()
    with (
        patch(
            "app.infrastructure.database_backup.backup_database",
            side_effect=OSError("backup unavailable"),
        ),
        pytest.raises(OSError, match="backup unavailable"),
    ):
        command.upgrade(cfg, "head")
    with sqlite3.connect(source) as conn:
        assert conn.execute("SELECT version_num FROM alembic_version").fetchone() == before
    command.upgrade(cfg, "head")
    backups = list((source.parent / "backups").glob("*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as conn:
        assert conn.execute("SELECT version_num FROM alembic_version").fetchone() == before
    command.check(cfg)
