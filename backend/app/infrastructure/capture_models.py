"""SQLAlchemy models for Chrome capture orchestration, workers, frames, and retries."""

from sqlalchemy import (
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class CaptureInstallationRecord(Base):
    __tablename__ = "capture_installations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    label: Mapped[str | None] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="connected")
    created_at: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    last_seen_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    revoked_at: Mapped[float | None] = mapped_column(Float, nullable=True)


class CapturePairingRequestRecord(Base):
    __tablename__ = "capture_pairing_requests"
    __table_args__ = (
        Index("ix_capture_pairing_requests_status", "status"),
        Index("ix_capture_pairing_requests_expires_at", "expires_at"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    installation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    secret_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    label: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[float] = mapped_column(Float, nullable=False)
    expires_at: Mapped[float] = mapped_column(Float, nullable=False)
    decided_at: Mapped[float | None] = mapped_column(Float, nullable=True)


class CaptureJobRecord(Base):
    __tablename__ = "capture_jobs"
    __table_args__ = (
        UniqueConstraint("owner_id", "request_id"),
        Index("ix_capture_jobs_video_id", "video_id"),
        Index("ix_capture_jobs_youtube_video_id", "youtube_video_id"),
        Index("ix_capture_jobs_status", "status"),
        Index("ix_capture_jobs_created_at", "created_at"),
        Index("ix_capture_jobs_status_created", "status", "created_at"),
        Index("ix_capture_jobs_video_created", "video_id", "created_at"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    owner_id: Mapped[str | None] = mapped_column(
        ForeignKey("capture_installations.id"), nullable=True
    )
    request_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    video_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("videos.id", ondelete="SET NULL"), nullable=True
    )
    youtube_video_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    processing_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default="canvas", server_default="canvas", index=True
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued")
    assigned_installation_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("capture_installations.id"), nullable=True
    )
    assigned_worker_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    assignment_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    lease_expires_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    updated_at: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    payload: Mapped[str] = mapped_column(Text)


class CaptureFrameRecord(Base):
    __tablename__ = "capture_frames"
    job_id: Mapped[str] = mapped_column(ForeignKey("capture_jobs.id"), primary_key=True)
    timestamp: Mapped[int] = mapped_column(Integer, primary_key=True)
    payload: Mapped[str] = mapped_column(Text)


class CaptureWorkerRecord(Base):
    __tablename__ = "capture_workers"
    __table_args__ = (Index("ix_capture_workers_lease_expires_at", "lease_expires_at"),)
    installation_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("capture_installations.id"), primary_key=True
    )
    worker_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    assigned_job_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("capture_jobs.id", ondelete="SET NULL"), nullable=True, unique=True
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="idle")
    last_heartbeat_at: Mapped[float] = mapped_column(Float, nullable=False)
    lease_expires_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    assignment_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[float] = mapped_column(Float, nullable=False)
    updated_at: Mapped[float] = mapped_column(Float, nullable=False)


class CaptureFrameRetryRecord(Base):
    __tablename__ = "capture_frame_retries"
    job_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("capture_jobs.id", ondelete="CASCADE"), primary_key=True
    )
    timestamp: Mapped[int] = mapped_column(Integer, primary_key=True)
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    failure_category: Mapped[str | None] = mapped_column(String(32), nullable=True)
    next_retry_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    retryable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    exhausted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    updated_at: Mapped[float] = mapped_column(Float, nullable=False)


class StreamEventRecord(Base):
    __tablename__ = "stream_events"
    __table_args__ = (Index("ix_stream_events_video_id", "youtube_video_id", "id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("capture_jobs.id"), nullable=False)
    youtube_video_id: Mapped[str] = mapped_column(String(32), nullable=False)
    at: Mapped[float] = mapped_column(Float, nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    stage: Mapped[str] = mapped_column(String(32), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)


class StreamAvailabilityRecord(Base):
    __tablename__ = "stream_availability"
    installation_id: Mapped[str] = mapped_column(
        ForeignKey("capture_installations.id"), primary_key=True
    )
    heartbeat_at: Mapped[float] = mapped_column(Float, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False)
    selected_workers: Mapped[int] = mapped_column(Integer, nullable=False)
    effective_capacity: Mapped[int] = mapped_column(Integer, nullable=False)
    active_workers: Mapped[int] = mapped_column(Integer, nullable=False)
