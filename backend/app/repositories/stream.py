"""Stream records reuse capture jobs, workers and serialized SQLite transactions."""

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import func, or_, select, text

from app.domain.capture import CaptureError
from app.domain.stream import StreamJob
from app.infrastructure.capture_models import CaptureJobRecord
from app.infrastructure.models import AppSettingRecord
from app.repositories.capture import CaptureRepository, CaptureTransaction

QUEUE_KEY = "stream_queue_running"


class StreamTransaction(CaptureTransaction):
    def stream_job(self, job_id: str) -> StreamJob:
        row = self.session.get(CaptureJobRecord, job_id)
        if row is None or row.processing_mode != "stream":
            raise CaptureError("Stream job not found", 404)
        return StreamJob.model_validate_json(row.payload)

    def stream_jobs(
        self,
        *,
        leased_only: bool = False,
        eligible_only: bool = False,
        processing_only: bool = False,
    ) -> Iterator[StreamJob]:
        statement = (
            select(CaptureJobRecord.payload)
            .where(CaptureJobRecord.processing_mode == "stream")
            .order_by(CaptureJobRecord.created_at, CaptureJobRecord.id)
            .execution_options(yield_per=20)
        )
        if processing_only:
            statement = statement.where(
                or_(
                    CaptureJobRecord.status.in_(
                        {"uploaded", "validating", "extracting", "generating_pdf", "retrying"}
                    ),
                    (CaptureJobRecord.status == "completed")
                    & (
                        func.coalesce(
                            func.json_extract(CaptureJobRecord.payload, "$.video_cleaned"), 0
                        )
                        == 0
                    ),
                )
            )
        if leased_only:
            statement = statement.where(CaptureJobRecord.lease_expires_at.is_not(None))
        if eligible_only:
            statement = statement.where(CaptureJobRecord.status.in_({"queued", "retrying"}))
        for payload in self.session.scalars(statement):
            yield StreamJob.model_validate_json(payload)

    def save_stream(self, job: StreamJob) -> None:
        row = self.session.get(CaptureJobRecord, job.id)
        if row is None:
            row = CaptureJobRecord(
                id=job.id,
                processing_mode="stream",
                request_id=str(job.request.request_id),
                youtube_video_id=job.request.youtube_video_id,
                created_at=job.created_at,
            )
            self.session.add(row)
        if job.video_db_id is not None:
            row.video_id = job.video_db_id
        row.status = job.status
        row.assigned_installation_id = job.assigned_installation_id
        row.assigned_worker_id = job.assigned_worker_id
        row.assignment_generation = job.assignment_generation
        row.lease_expires_at = job.lease_expires_at
        row.updated_at = job.updated_at
        row.payload = job.model_dump_json()

    def queue_running(self) -> bool:
        row = self.session.get(AppSettingRecord, QUEUE_KEY)
        return row is not None and row.value_json == "true"

    def set_queue_running(self, running: bool) -> None:
        row = self.session.get(AppSettingRecord, QUEUE_KEY)
        if row is None:
            row = AppSettingRecord(key=QUEUE_KEY)
            self.session.add(row)
        row.value_json = "true" if running else "false"


class StreamRepository(CaptureRepository):
    @contextmanager
    def stream_transaction(self) -> Iterator[StreamTransaction]:
        with self.sessions() as session, session.begin():
            session.execute(text("BEGIN IMMEDIATE"))
            yield StreamTransaction(session)
