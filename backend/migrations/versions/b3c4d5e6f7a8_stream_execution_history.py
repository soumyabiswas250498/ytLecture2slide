"""Add execution events and expiring local worker availability; no historical backfill."""

import sqlalchemy as sa
from alembic import op

revision: str = "b3c4d5e6f7a8"
down_revision: str | None = "f9a1b2c3d4e5"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "stream_events",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("job_id", sa.String(36), sa.ForeignKey("capture_jobs.id"), nullable=False),
        sa.Column("youtube_video_id", sa.String(32), nullable=False),
        sa.Column("at", sa.Float(), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("stage", sa.String(32), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
    )
    op.create_index("ix_stream_events_video_id", "stream_events", ["youtube_video_id", "id"])
    op.create_table(
        "stream_availability",
        sa.Column(
            "installation_id",
            sa.String(36),
            sa.ForeignKey("capture_installations.id"),
            primary_key=True,
        ),
        sa.Column("heartbeat_at", sa.Float(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("selected_workers", sa.Integer(), nullable=False),
        sa.Column("effective_capacity", sa.Integer(), nullable=False),
        sa.Column("active_workers", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("stream_availability")
    op.drop_index("ix_stream_events_video_id", table_name="stream_events")
    op.drop_table("stream_events")
