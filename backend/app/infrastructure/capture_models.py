"""Isolated POC tables; production video/slide records are never touched."""

from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class CaptureInstallationRecord(Base):
    __tablename__ = "capture_installations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)


class CaptureJobRecord(Base):
    __tablename__ = "capture_jobs"
    __table_args__ = (UniqueConstraint("owner_id", "request_id"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("capture_installations.id"))
    request_id: Mapped[str] = mapped_column(String(36))
    payload: Mapped[str] = mapped_column(Text)


class CaptureFrameRecord(Base):
    __tablename__ = "capture_frames"
    job_id: Mapped[str] = mapped_column(ForeignKey("capture_jobs.id"), primary_key=True)
    timestamp: Mapped[int] = mapped_column(Integer, primary_key=True)
    payload: Mapped[str] = mapped_column(Text)
