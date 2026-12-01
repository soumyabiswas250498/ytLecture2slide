"""extension pairing requests and installation lifecycle

Revision ID: f1a2b3c4d5e6
Revises: e1a2b3c4d5e6
Create Date: 2026-11-29 12:45:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f1a2b3c4d5e6"
down_revision: str | Sequence[str] | None = "e1a2b3c4d5e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("capture_installations") as batch_op:
        batch_op.add_column(sa.Column("label", sa.String(128), nullable=True))
        batch_op.add_column(
            sa.Column("status", sa.String(32), nullable=False, server_default="connected")
        )
        batch_op.add_column(
            sa.Column("created_at", sa.Float(), nullable=False, server_default="0.0")
        )
        batch_op.add_column(sa.Column("last_seen_at", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("revoked_at", sa.Float(), nullable=True))

    op.create_table(
        "capture_pairing_requests",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("installation_id", sa.String(36), nullable=False),
        sa.Column("secret_hash", sa.String(64), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default="pending"),
        sa.Column("label", sa.String(128), nullable=True),
        sa.Column("created_at", sa.Float(), nullable=False),
        sa.Column("expires_at", sa.Float(), nullable=False),
        sa.Column("decided_at", sa.Float(), nullable=True),
    )
    op.create_index(
        "ix_capture_pairing_requests_status",
        "capture_pairing_requests",
        ["status"],
    )
    op.create_index(
        "ix_capture_pairing_requests_expires_at",
        "capture_pairing_requests",
        ["expires_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_capture_pairing_requests_expires_at",
        table_name="capture_pairing_requests",
    )
    op.drop_index(
        "ix_capture_pairing_requests_status",
        table_name="capture_pairing_requests",
    )
    op.drop_table("capture_pairing_requests")
    with op.batch_alter_table("capture_installations") as batch_op:
        batch_op.drop_column("revoked_at")
        batch_op.drop_column("last_seen_at")
        batch_op.drop_column("created_at")
        batch_op.drop_column("status")
        batch_op.drop_column("label")
