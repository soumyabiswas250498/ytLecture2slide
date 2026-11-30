"""Distinguish stream jobs without rewriting historical Canvas payloads."""

import sqlalchemy as sa
from alembic import op

revision: str = "f9a1b2c3d4e5"
down_revision: str | None = "a2f3b4c5d6e7"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "capture_jobs",
        sa.Column("processing_mode", sa.String(16), nullable=False, server_default="canvas"),
    )
    op.create_index("ix_capture_jobs_processing_mode", "capture_jobs", ["processing_mode"])


def downgrade() -> None:
    op.drop_index("ix_capture_jobs_processing_mode", table_name="capture_jobs")
    op.drop_column("capture_jobs", "processing_mode")
