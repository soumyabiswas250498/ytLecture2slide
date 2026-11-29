"""drop obsolete apscheduler and orphaned alembic tmp tables

Revision ID: e1a2b3c4d5e6
Revises: d9e2f3a4b5c6
Create Date: 2026-11-29 12:10:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e1a2b3c4d5e6"
down_revision: str | Sequence[str] | None = "d9e2f3a4b5c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "apscheduler_jobs" in existing_tables:
        existing_indexes = {idx["name"] for idx in inspector.get_indexes("apscheduler_jobs")}
        if "ix_apscheduler_jobs_next_run_time" in existing_indexes:
            op.drop_index("ix_apscheduler_jobs_next_run_time", table_name="apscheduler_jobs")
        op.drop_table("apscheduler_jobs")

    if "_alembic_tmp_videos" in existing_tables:
        op.drop_table("_alembic_tmp_videos")


def downgrade() -> None:
    # _alembic_tmp_videos is an orphaned SQLite batch-migration artifact and
    # apscheduler_jobs belongs to the retired APScheduler dependency.
    pass
