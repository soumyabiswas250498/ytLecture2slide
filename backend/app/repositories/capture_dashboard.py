"""Bounded capture dashboard queries; never inspect screenshot files."""

import time
from collections import Counter

from sqlalchemy import ColumnElement, Select, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.domain.capture import ACTIVE_WORKER_JOB_STATUSES, CaptureJob
from app.domain.capture_dashboard import CaptureDashboardStats, CaptureJobPage
from app.infrastructure.capture_models import (
    CaptureInstallationRecord,
    CaptureJobRecord,
    CaptureWorkerRecord,
)
from app.infrastructure.models import PdfGenerationRecord, VideoRecord


class CaptureDashboardRepository:
    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self.sessions = sessions

    def jobs(
        self,
        *,
        search: str = "",
        status: str = "",
        video_ids: list[int] | None = None,
        page: int = 1,
        page_size: int = 20,
        oldest_first: bool = False,
    ) -> CaptureJobPage:
        with self.sessions() as session:
            filters: list[ColumnElement[bool]] = [CaptureJobRecord.processing_mode == "canvas"]
            if search:
                escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                filters.append(
                    func.json_extract(CaptureJobRecord.payload, "$.request.title").ilike(
                        f"%{escaped}%", escape="\\"
                    )
                )
            if status == "active":
                filters.append(
                    CaptureJobRecord.status.in_(ACTIVE_WORKER_JOB_STATUSES | {"generating_pdf"})
                )
            elif status:
                filters.append(CaptureJobRecord.status == status)
            if video_ids is not None:
                filters.append(CaptureJobRecord.video_id.in_(video_ids))
                latest = (
                    select(
                        CaptureJobRecord.id.label("id"),
                        func.row_number()
                        .over(
                            partition_by=CaptureJobRecord.video_id,
                            order_by=(CaptureJobRecord.created_at.desc(), CaptureJobRecord.id),
                        )
                        .label("position"),
                    )
                    .where(
                        CaptureJobRecord.video_id.in_(video_ids),
                        CaptureJobRecord.processing_mode == "canvas",
                    )
                    .subquery()
                )
                filters.append(
                    CaptureJobRecord.id.in_(select(latest.c.id).where(latest.c.position == 1))
                )
            total = (
                session.scalar(select(func.count()).select_from(CaptureJobRecord).where(*filters))
                or 0
            )
            order = (
                CaptureJobRecord.created_at.asc()
                if oldest_first
                else CaptureJobRecord.created_at.desc()
            )
            rows = session.execute(
                select(CaptureJobRecord.payload, VideoRecord.is_excluded)
                .outerjoin(VideoRecord, VideoRecord.id == CaptureJobRecord.video_id)
                .where(*filters)
                .order_by(order, CaptureJobRecord.id)
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
            return CaptureJobPage(
                items=[
                    self.with_timing(
                        CaptureJob.model_validate_json(row).model_copy(
                            update={"is_excluded": bool(excluded)}
                        )
                    )
                    for row, excluded in rows
                ],
                total=total,
                page=page,
                page_size=page_size,
                total_pages=max(1, (total + page_size - 1) // page_size),
            )

    @staticmethod
    def with_timing(job: CaptureJob) -> CaptureJob:
        live = job.status in ACTIVE_WORKER_JOB_STATUSES or job.status == "generating_pdf"
        job.elapsed_seconds = max(0, (time.time() if live else job.updated_at) - job.created_at)
        if live and job.captured:
            job.estimated_remaining_seconds = (
                job.elapsed_seconds / len(job.captured) * len(job.missing_timestamps)
            )
        return job

    def stats(self, *, capacity: int, timeout: int) -> CaptureDashboardStats:
        with self.sessions() as session:
            counts = Counter(
                dict(
                    session.execute(
                        select(CaptureJobRecord.status, func.count()).group_by(
                            CaptureJobRecord.status
                        )
                    ).all()
                )
            )
            processed = select(CaptureJobRecord.video_id).where(
                CaptureJobRecord.status != "cancelled",
                CaptureJobRecord.video_id.is_not(None),
            )
            historical = select(PdfGenerationRecord.video_id).where(
                PdfGenerationRecord.pdf_path.is_not(None)
            )

            def count(stmt: Select[int]) -> int:
                return int(session.scalar(stmt) or 0)

            now = time.time()
            return CaptureDashboardStats(
                discovered=count(select(func.count()).select_from(VideoRecord)),
                eligible_unprocessed=count(
                    select(func.count())
                    .select_from(VideoRecord)
                    .where(
                        VideoRecord.is_excluded.is_(False),
                        VideoRecord.duration_seconds > 0,
                        VideoRecord.id.not_in(processed),
                        VideoRecord.id.not_in(historical),
                    )
                ),
                queued=counts["queued"],
                active=sum(
                    counts[s]
                    for s in ACTIVE_WORKER_JOB_STATUSES
                    | {
                        "preparing",
                        "downloading",
                        "downloaded",
                        "uploading",
                        "uploaded",
                        "validating",
                        "extracting",
                    }
                )
                + counts["generating_pdf"],
                completed=count(
                    select(func.count()).select_from(
                        select(CaptureJobRecord.youtube_video_id)
                        .where(
                            CaptureJobRecord.status == "completed",
                        )
                        .union(
                            select(VideoRecord.youtube_video_id)
                            .join(
                                PdfGenerationRecord, PdfGenerationRecord.video_id == VideoRecord.id
                            )
                            .where(PdfGenerationRecord.pdf_path.is_not(None))
                        )
                        .subquery()
                    )
                ),
                attention=counts["failed"] + counts["awaiting_user_action"],
                pdfs=count(
                    select(func.count())
                    .select_from(CaptureJobRecord)
                    .where(
                        func.json_extract(CaptureJobRecord.payload, "$.pdf_size") > 0,
                    )
                )
                + count(
                    select(func.count())
                    .select_from(PdfGenerationRecord)
                    .where(PdfGenerationRecord.pdf_path.is_not(None))
                ),
                connected_extensions=count(
                    select(func.count())
                    .select_from(CaptureInstallationRecord)
                    .where(
                        CaptureInstallationRecord.status == "connected",
                        CaptureInstallationRecord.last_seen_at > now - timeout,
                    )
                ),
                active_workers=count(
                    select(func.count())
                    .select_from(CaptureWorkerRecord)
                    .where(
                        CaptureWorkerRecord.status.in_(["assigned", "capturing"]),
                        CaptureWorkerRecord.last_heartbeat_at > now - timeout,
                    )
                ),
                capacity=capacity,
            )
