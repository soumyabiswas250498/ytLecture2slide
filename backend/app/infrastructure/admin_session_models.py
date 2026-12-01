"""Only session digests are persisted; raw cookies never enter the database."""

from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class AdminSessionRecord(Base):
    __tablename__ = "admin_sessions"

    digest: Mapped[str] = mapped_column(primary_key=True)
    secret_fingerprint: Mapped[str]
    expires_at: Mapped[float]
