"""Bulk stream queue policy and dashboard application facade."""

import time
from uuid import uuid4

from app.domain.capture import BulkJobSkipItem, CreateCaptureJobsRequest
from app.domain.stream import StreamCreate, StreamJob
from app.domain.stream_dashboard import JobPage, Overview, QueueResult
from app.repositories.stream_dashboard import StreamDashboardRepository
from app.services.capture import CaptureService
from app.services.stream import StreamService


class StreamDashboard:
    def __init__(self, controller: StreamService, capture: CaptureService) -> None:
        self.controller = controller
        self.capture = capture
        self.repository = StreamDashboardRepository(controller.repository, capture.settings)

    def queue(self, request: CreateCaptureJobsRequest) -> QueueResult:
        result = QueueResult()
        # One serialized transaction prevents two dashboards queueing the same video.
        with self.controller.repository.stream_transaction() as tx:
            existing = list(tx.stream_jobs())
            for spec in request.videos:
                video = None
                if self.capture.videos:
                    video = (
                        self.capture.videos.get_by_id(spec.video_db_id)
                        if spec.video_db_id is not None
                        else self.capture.videos.find_by_youtube_id(spec.youtube_video_id or "")
                    )
                yt = video.youtube_video_id if video else spec.youtube_video_id
                title = video.title if video else spec.title
                reason = None
                if not yt or not title or (spec.video_db_id is not None and video is None):
                    reason = "missing_video_metadata"
                elif self.capture._is_excluded(title, video.id if video else None)[0]:
                    reason = "excluded_by_keyword"
                elif any(
                    j.request.youtube_video_id == yt
                    and j.status not in {"completed", "cancelled", "failed"}
                    for j in existing
                ) or any(
                    j.status not in {"completed", "cancelled", "failed"}
                    for j in tx.jobs(youtube_video_id=yt)
                ):
                    reason = "duplicate_unfinished_job"
                elif not request.regenerate and (
                    any(j.request.youtube_video_id == yt and j.pdf_size > 0 for j in existing)
                    or self.capture._has_valid_completed_pdf(tx, yt, video.id if video else None)
                ):
                    reason = "completed_pdf_exists"
                if reason:
                    result.skipped.append(
                        BulkJobSkipItem(identifier=str(spec.video_db_id or yt), reason=reason)
                    )
                    continue
                assert yt and title
                now = time.time()
                job = StreamJob(
                    id=str(uuid4()),
                    request=StreamCreate(
                        request_id=uuid4(),
                        youtube_video_id=yt,
                        title=title,
                        authorized=True,
                        interval_seconds=self.capture.settings.capture_interval_seconds,
                    ),
                    video_db_id=video.id if video else None,
                    created_at=now,
                    updated_at=now,
                    timestamps=spec.timestamps or [],
                )
                tx.save_stream(job)
                existing.append(job)
                result.created.append(job)
            if result.created:
                tx.set_queue_running(True)
        return result

    def jobs(
        self,
        search: str,
        status: str,
        video_ids: list[int] | None,
        page: int,
        page_size: int,
        oldest_first: bool,
    ) -> JobPage:
        self.controller.recover()
        return self.repository.jobs(search, status, video_ids, page, page_size, oldest_first)

    def overview(self) -> Overview:
        self.controller.recover()
        return self.repository.overview()
