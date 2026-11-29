"""Backend-controlled capture orchestration, workers, and per-timestamp retries."""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d9e2f3a4b5c6"
down_revision: str | Sequence[str] | None = "c8a1b2c3d4e5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("capture_jobs") as batch_op:
        batch_op.alter_column("owner_id", existing_type=sa.String(36), nullable=True)
        batch_op.alter_column("request_id", existing_type=sa.String(36), nullable=True)
        batch_op.add_column(
            sa.Column(
                "video_id",
                sa.Integer(),
                sa.ForeignKey("videos.id", name="fk_capture_jobs_video_id", ondelete="SET NULL"),
                nullable=True,
            )
        )
        batch_op.add_column(sa.Column("youtube_video_id", sa.String(32), nullable=True))
        batch_op.add_column(
            sa.Column("status", sa.String(32), nullable=False, server_default="queued")
        )
        batch_op.add_column(
            sa.Column(
                "assigned_installation_id",
                sa.String(36),
                sa.ForeignKey(
                    "capture_installations.id",
                    name="fk_capture_jobs_assigned_installation_id",
                ),
                nullable=True,
            )
        )
        batch_op.add_column(sa.Column("assigned_worker_id", sa.String(64), nullable=True))
        batch_op.add_column(
            sa.Column("assignment_generation", sa.Integer(), nullable=False, server_default="0")
        )
        batch_op.add_column(sa.Column("lease_expires_at", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("created_at", sa.Float(), nullable=False, server_default="0"))
        batch_op.add_column(sa.Column("updated_at", sa.Float(), nullable=False, server_default="0"))
        batch_op.create_index("ix_capture_jobs_video_id", ["video_id"])
        batch_op.create_index("ix_capture_jobs_youtube_video_id", ["youtube_video_id"])
        batch_op.create_index("ix_capture_jobs_status", ["status"])
        batch_op.create_index("ix_capture_jobs_created_at", ["created_at"])

    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, payload FROM capture_jobs")).fetchall()
    for row_id, raw_payload in rows:
        try:
            if not isinstance(raw_payload, (str, bytes, bytearray)):
                continue
            data = json.loads(raw_payload)
        except (TypeError, ValueError):
            continue
        req = data.get("request") if isinstance(data, dict) else None
        yt_id = req.get("video_id") if isinstance(req, dict) else None
        raw_status = data.get("status", "queued") if isinstance(data, dict) else "queued"
        status = "queued" if raw_status == "ready" else str(raw_status)
        created_at = float(data.get("created_at", 0.0) or 0.0) if isinstance(data, dict) else 0.0
        updated_at = float(data.get("updated_at", 0.0) or 0.0) if isinstance(data, dict) else 0.0
        video_db_id = None
        if isinstance(yt_id, str):
            video_row = conn.execute(
                sa.text("SELECT id FROM videos WHERE youtube_video_id = :yt_id"),
                {"yt_id": yt_id},
            ).fetchone()
            if video_row is not None:
                video_db_id = int(video_row[0])
        conn.execute(
            sa.text(
                "UPDATE capture_jobs SET video_id = :video_id, youtube_video_id = :yt_id, "
                "status = :status, created_at = :created_at, updated_at = :updated_at "
                "WHERE id = :id"
            ),
            {
                "id": row_id,
                "video_id": video_db_id,
                "yt_id": yt_id,
                "status": status,
                "created_at": created_at,
                "updated_at": updated_at,
            },
        )

    op.create_table(
        "capture_workers",
        sa.Column(
            "installation_id",
            sa.String(36),
            sa.ForeignKey("capture_installations.id"),
            primary_key=True,
        ),
        sa.Column("worker_id", sa.String(64), primary_key=True),
        sa.Column(
            "assigned_job_id",
            sa.String(36),
            sa.ForeignKey("capture_jobs.id", ondelete="SET NULL"),
            nullable=True,
            unique=True,
        ),
        sa.Column("status", sa.String(32), nullable=False, server_default="idle"),
        sa.Column("last_heartbeat_at", sa.Float(), nullable=False),
        sa.Column("lease_expires_at", sa.Float(), nullable=True),
        sa.Column("assignment_generation", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.Float(), nullable=False),
        sa.Column("updated_at", sa.Float(), nullable=False),
    )
    op.create_index("ix_capture_workers_lease_expires_at", "capture_workers", ["lease_expires_at"])

    op.create_table(
        "capture_frame_retries",
        sa.Column(
            "job_id",
            sa.String(36),
            sa.ForeignKey("capture_jobs.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("timestamp", sa.Integer(), primary_key=True),
        sa.Column("attempt_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_failure_reason", sa.Text(), nullable=True),
        sa.Column("failure_category", sa.String(32), nullable=True),
        sa.Column("next_retry_at", sa.Float(), nullable=True),
        sa.Column("retryable", sa.Boolean(), nullable=False, server_default="1"),
        sa.Column("exhausted", sa.Boolean(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.Float(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("capture_frame_retries")
    op.drop_index("ix_capture_workers_lease_expires_at", table_name="capture_workers")
    op.drop_table("capture_workers")
    with op.batch_alter_table("capture_jobs") as batch_op:
        batch_op.drop_index("ix_capture_jobs_created_at")
        batch_op.drop_index("ix_capture_jobs_status")
        batch_op.drop_index("ix_capture_jobs_youtube_video_id")
        batch_op.drop_index("ix_capture_jobs_video_id")
        batch_op.drop_column("updated_at")
        batch_op.drop_column("created_at")
        batch_op.drop_column("lease_expires_at")
        batch_op.drop_column("assignment_generation")
        batch_op.drop_column("assigned_worker_id")
        batch_op.drop_column("assigned_installation_id")
        batch_op.drop_column("status")
        batch_op.drop_column("youtube_video_id")
        batch_op.drop_column("video_id")
        batch_op.alter_column("request_id", existing_type=sa.String(36), nullable=False)
        batch_op.alter_column("owner_id", existing_type=sa.String(36), nullable=False)
