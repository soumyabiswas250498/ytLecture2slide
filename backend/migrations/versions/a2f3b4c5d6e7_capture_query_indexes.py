"""Add composite indexes for queued jobs and latest per-video dashboard jobs.

Revision ID: a2f3b4c5d6e7
Revises: f1a2b3c4d5e6
"""

from alembic import op

revision: str = "a2f3b4c5d6e7"
down_revision: str | None = "f1a2b3c4d5e6"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_index("ix_capture_jobs_status_created", "capture_jobs", ["status", "created_at"])
    op.create_index("ix_capture_jobs_video_created", "capture_jobs", ["video_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_capture_jobs_video_created", table_name="capture_jobs")
    op.drop_index("ix_capture_jobs_status_created", table_name="capture_jobs")
