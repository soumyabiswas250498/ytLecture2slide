"""Isolated Chrome extension capture POC tables."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c8a1b2c3d4e5"
down_revision: str | Sequence[str] | None = "b2c3d4e5f6a7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "capture_installations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
    )
    op.create_table(
        "capture_jobs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "owner_id", sa.String(36), sa.ForeignKey("capture_installations.id"), nullable=False
        ),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("payload", sa.Text(), nullable=False),
        sa.UniqueConstraint("owner_id", "request_id"),
    )
    op.create_table(
        "capture_frames",
        sa.Column("job_id", sa.String(36), sa.ForeignKey("capture_jobs.id"), primary_key=True),
        sa.Column("timestamp", sa.Integer(), primary_key=True),
        sa.Column("payload", sa.Text(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("capture_frames")
    op.drop_table("capture_jobs")
    op.drop_table("capture_installations")
