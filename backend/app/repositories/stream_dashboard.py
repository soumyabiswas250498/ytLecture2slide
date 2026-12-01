"""Batched SQL dashboard reads; progress polling never inspects media files."""

import time

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.capture import WorkerState
from app.domain.stream import StreamJob
from app.domain.stream_dashboard import DashboardJob, JobPage, Overview
from app.domain.stream_readiness import READINESS_LABELS
from app.infrastructure.capture_models import (
    CaptureInstallationRecord,
    CaptureJobRecord,
    CaptureWorkerRecord,
    StreamAvailabilityRecord,
)
from app.infrastructure.models import VideoRecord
from app.repositories.stream import StreamRepository

ACTIVE = {
    "preparing",
    "downloading",
    "downloaded",
    "uploading",
    "uploaded",
    "validating",
    "extracting",
    "generating_pdf",
    "retrying",
}


class StreamDashboardRepository:
    def __init__(self, repository: StreamRepository, settings: Settings) -> None:
        self.repository = repository
        self.settings = settings

    def jobs(
        self,
        search: str,
        status: str,
        video_ids: list[int] | None,
        page: int,
        page_size: int,
        oldest_first: bool,
    ) -> JobPage:
        with self.repository.sessions() as session:
            filters = [CaptureJobRecord.processing_mode == "stream"]
            if search:
                escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                filters.append(
                    func.json_extract(CaptureJobRecord.payload, "$.request.title").ilike(
                        f"%{escaped}%", escape="\\"
                    )
                )
            if status:
                filters.append(
                    CaptureJobRecord.status.in_(ACTIVE)
                    if status == "active"
                    else CaptureJobRecord.status == status
                )
            if video_ids is not None:
                latest = (
                    select(
                        CaptureJobRecord.id.label("id"),
                        func.row_number()
                        .over(
                            partition_by=CaptureJobRecord.youtube_video_id,
                            order_by=(CaptureJobRecord.created_at.desc(), CaptureJobRecord.id),
                        )
                        .label("position"),
                    )
                    .where(CaptureJobRecord.processing_mode == "stream")
                    .subquery()
                )
                filters.append(
                    CaptureJobRecord.id.in_(select(latest.c.id).where(latest.c.position == 1))
                )
                filters.append(VideoRecord.id.in_(video_ids))
            base = (
                select(CaptureJobRecord.payload, VideoRecord.id, VideoRecord.is_excluded)
                .outerjoin(
                    VideoRecord, CaptureJobRecord.youtube_video_id == VideoRecord.youtube_video_id
                )
                .where(*filters)
            )
            total = session.scalar(select(func.count()).select_from(base.subquery())) or 0
            rows = session.execute(
                base.order_by(
                    CaptureJobRecord.created_at.asc()
                    if oldest_first
                    else CaptureJobRecord.created_at.desc(),
                    CaptureJobRecord.id,
                )
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
            now = time.time()
            available = list(
                session.scalars(
                    select(StreamAvailabilityRecord)
                    .join(
                        CaptureInstallationRecord,
                        StreamAvailabilityRecord.installation_id == CaptureInstallationRecord.id,
                    )
                    .where(
                        CaptureInstallationRecord.status == "connected",
                        StreamAvailabilityRecord.heartbeat_at
                        > now - self.settings.capture_lease_timeout_seconds,
                    )
                )
            )
            queue_running = self._queue_running(session)
            items = []
            for payload, video_id, excluded in rows:
                job = DashboardJob.model_validate_json(payload)
                job.video_db_id = video_id
                job.is_excluded = bool(excluded)
                now = time.time()
                job.elapsed_seconds = max(
                    0,
                    (
                        job.updated_at
                        if job.status
                        in {"completed", "failed", "cancelled", "paused", "awaiting_user_action"}
                        else now
                    )
                    - job.created_at,
                )
                job.retry_remaining_seconds = (
                    max(0, job.next_retry_at - now) if job.next_retry_at else None
                )
                job.can_retry = job.retry_count <= self.settings.capture_max_retries
                if job.status in {"retrying", "failed", "awaiting_user_action"}:
                    job.active_error = job.failure_reason
                if job.status == "retrying":
                    job.waiting_reason = READINESS_LABELS.get(job.failure_reason or "") or (
                        "Waiting for worker recovery"
                        if job.failure_reason == "worker_disconnected"
                        and job.lease_expires_at is None
                        and not job.receipt_id
                        and not job.retry_remaining_seconds
                        else "Waiting for retry"
                    )
                elif job.status == "queued":
                    candidates = [
                        a
                        for a in available
                        if not job.retained_media_id
                        or a.installation_id == job.media_installation_id
                    ]
                    if not queue_running:
                        job.waiting_reason = "Queue paused"
                    elif not candidates:
                        job.waiting_reason = "Waiting for extension connection"
                    elif not any(a.enabled and a.effective_capacity > 0 for a in candidates):
                        job.waiting_reason = "Waiting for workers to start"
                    else:
                        job.waiting_reason = "Waiting for available worker"
                items.append(job)
            return JobPage(
                items=items,
                total=total,
                page=page,
                total_pages=max(1, (total + page_size - 1) // page_size),
            )

    @staticmethod
    def _queue_running(session: "Session") -> bool:
        from app.infrastructure.models import AppSettingRecord
        from app.repositories.stream import QUEUE_KEY

        row = session.get(AppSettingRecord, QUEUE_KEY)
        return row is not None and row.value_json == "true"

    def overview(self) -> Overview:
        with self.repository.stream_transaction() as tx:
            jobs = [
                StreamJob.model_validate_json(payload)
                for payload in tx.session.scalars(
                    select(CaptureJobRecord.payload).where(
                        CaptureJobRecord.processing_mode == "stream",
                        or_(
                            CaptureJobRecord.lease_expires_at.is_not(None),
                            CaptureJobRecord.status.in_(
                                {"uploaded", "validating", "extracting", "generating_pdf"}
                            ),
                        ),
                    )
                )
            ]
            workers = [
                WorkerState.model_validate(
                    {
                        column.name: getattr(row, column.name)
                        for column in CaptureWorkerRecord.__table__.columns
                        if column.name in WorkerState.model_fields
                    }
                )
                for row in tx.session.scalars(select(CaptureWorkerRecord))
            ]
            now = time.time()
            for worker in workers:
                if worker.last_heartbeat_at < now - self.settings.capture_lease_timeout_seconds:
                    worker.status = "offline"
            return Overview(
                workers=workers,
                assignments=[j for j in jobs if j.lease_expires_at],
                processing_capacity=self.settings.stream_processing_limit,
                active_processing=[
                    j for j in jobs if j.status in {"validating", "extracting", "generating_pdf"}
                ],
                pending_uploaded=sum(j.status == "uploaded" for j in jobs),
                acquisition_capacity=self.settings.capture_concurrent_limit,
                running=tx.queue_running(),
            )
