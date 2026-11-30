"""Transactional SQLite persistence for capture jobs, workers, frames, and retries."""

import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import cast

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.domain.capture import (
    CaptureError,
    CaptureFrame,
    CaptureJob,
    FailureCategory,
    FrameRetryState,
    InstallationStatus,
    PairingRequestStatus,
    PairingRequestView,
    WorkerState,
    WorkerStatus,
)
from app.infrastructure.capture_models import (
    CaptureFrameRecord,
    CaptureFrameRetryRecord,
    CaptureInstallationRecord,
    CaptureJobRecord,
    CapturePairingRequestRecord,
    CaptureWorkerRecord,
)


class CaptureTransaction:
    def __init__(self, session: Session) -> None:
        self.session = session

    def owner(self, token_hash: str, *, seen_interval_seconds: float = 0) -> str:
        record = self.session.scalar(
            select(CaptureInstallationRecord).where(
                CaptureInstallationRecord.token_hash == token_hash
            )
        )
        if record is None:
            raise CaptureError("Invalid extension credential", 401)
        if record.status != "connected":
            raise CaptureError("Extension connection has been revoked", 401)
        now = time.time()
        if record.last_seen_at is None or now - record.last_seen_at >= seen_interval_seconds:
            record.last_seen_at = now
        return record.id

    def register(self, installation_id: str, token_hash: str, *, label: str | None = None) -> None:
        now = time.time()
        record = self.session.get(CaptureInstallationRecord, installation_id)
        if record is None:
            self.session.add(
                CaptureInstallationRecord(
                    id=installation_id,
                    token_hash=token_hash,
                    label=label,
                    status="connected",
                    created_at=now,
                    last_seen_at=now,
                    revoked_at=None,
                )
            )
        else:
            record.token_hash = token_hash
            if label is not None:
                record.label = label
            record.status = "connected"
            record.last_seen_at = now
            record.revoked_at = None

    def jobs(
        self,
        owner: str | None = None,
        *,
        status: str | None = None,
        youtube_video_id: str | None = None,
    ) -> list[CaptureJob]:
        statement = (
            select(CaptureJobRecord)
            .where(CaptureJobRecord.processing_mode == "canvas")
            .order_by(CaptureJobRecord.created_at.asc())
        )
        if owner is not None:
            statement = statement.where(
                (CaptureJobRecord.owner_id == owner)
                | (CaptureJobRecord.assigned_installation_id == owner)
            )
        if status is not None:
            statement = statement.where(CaptureJobRecord.status == status)
        if youtube_video_id is not None:
            statement = statement.where(CaptureJobRecord.youtube_video_id == youtube_video_id)
        return [
            CaptureJob.model_validate_json(record.payload)
            for record in self.session.scalars(statement)
        ]

    def queued_candidates(self) -> Iterator[CaptureJob]:
        """Stream candidates so a large queue does not load every schedule into memory."""
        statement = (
            select(CaptureJobRecord.payload)
            .where(
                CaptureJobRecord.status == "queued", CaptureJobRecord.processing_mode == "canvas"
            )
            .order_by(CaptureJobRecord.created_at, CaptureJobRecord.id)
            .execution_options(yield_per=20)
        )
        for payload in self.session.scalars(statement):
            yield CaptureJob.model_validate_json(payload)

    def active_job_count(self) -> int:
        return int(
            self.session.scalar(
                select(func.count())
                .select_from(CaptureWorkerRecord)
                .where(CaptureWorkerRecord.assigned_job_id.is_not(None))
            )
            or 0
        )

    def job(self, owner: str | None, job_id: str) -> CaptureJob:
        record = self.session.get(CaptureJobRecord, job_id)
        if record is None or record.processing_mode != "canvas":
            raise CaptureError("Capture job not found", 404)
        if owner is not None and (
            record.owner_id != owner and record.assigned_installation_id != owner
        ):
            raise CaptureError("Capture job not found", 404)
        return CaptureJob.model_validate_json(record.payload)

    def save(self, owner: str | None, job: CaptureJob) -> None:
        record = self.session.get(CaptureJobRecord, job.id)
        payload = job.model_dump_json()
        if record is None:
            self.session.add(
                CaptureJobRecord(
                    id=job.id,
                    owner_id=owner,
                    request_id=str(job.request.request_id),
                    video_id=job.video_db_id,
                    youtube_video_id=job.request.video_id,
                    status=job.status,
                    assigned_installation_id=job.assigned_installation_id,
                    assigned_worker_id=job.assigned_worker_id,
                    assignment_generation=job.assignment_generation,
                    lease_expires_at=job.lease_expires_at,
                    created_at=job.created_at,
                    updated_at=job.updated_at,
                    payload=payload,
                )
            )
        else:
            record.video_id = job.video_db_id
            record.youtube_video_id = job.request.video_id
            record.status = job.status
            record.assigned_installation_id = job.assigned_installation_id
            record.assigned_worker_id = job.assigned_worker_id
            record.assignment_generation = job.assignment_generation
            record.lease_expires_at = job.lease_expires_at
            record.created_at = job.created_at
            record.updated_at = job.updated_at
            record.payload = payload

    def frames(self, job_id: str, timestamps: list[int] | None = None) -> list[CaptureFrame]:
        filters = [CaptureFrameRecord.job_id == job_id]
        if timestamps is not None:
            filters.append(CaptureFrameRecord.timestamp.in_(timestamps))
        return [
            CaptureFrame.model_validate_json(row.payload)
            for row in self.session.scalars(
                select(CaptureFrameRecord)
                .where(*filters)
                .order_by(CaptureFrameRecord.timestamp.asc())
            )
        ]

    def add_frame(self, job_id: str, frame: CaptureFrame) -> None:
        existing = self.session.get(CaptureFrameRecord, (job_id, frame.timestamp))
        if existing is None:
            self.session.add(
                CaptureFrameRecord(
                    job_id=job_id, timestamp=frame.timestamp, payload=frame.model_dump_json()
                )
            )
        else:
            existing.payload = frame.model_dump_json()

    def _to_worker(self, record: CaptureWorkerRecord) -> WorkerState:
        return WorkerState(
            installation_id=record.installation_id,
            worker_id=record.worker_id,
            assigned_job_id=record.assigned_job_id,
            status=cast(WorkerStatus, record.status),
            last_heartbeat_at=record.last_heartbeat_at,
            lease_expires_at=record.lease_expires_at,
            assignment_generation=record.assignment_generation,
            last_error=record.last_error,
        )

    def list_workers(self, installation_id: str | None = None) -> list[WorkerState]:
        statement = select(CaptureWorkerRecord).order_by(
            CaptureWorkerRecord.installation_id.asc(), CaptureWorkerRecord.worker_id.asc()
        )
        if installation_id is not None:
            statement = statement.where(CaptureWorkerRecord.installation_id == installation_id)
        return [self._to_worker(row) for row in self.session.scalars(statement)]

    def get_worker(self, installation_id: str, worker_id: str) -> WorkerState | None:
        record = self.session.get(CaptureWorkerRecord, (installation_id, worker_id))
        return self._to_worker(record) if record is not None else None

    def upsert_worker(self, worker: WorkerState, *, now: float) -> None:
        record = self.session.get(CaptureWorkerRecord, (worker.installation_id, worker.worker_id))
        if record is None:
            self.session.add(
                CaptureWorkerRecord(
                    installation_id=worker.installation_id,
                    worker_id=worker.worker_id,
                    assigned_job_id=worker.assigned_job_id,
                    status=worker.status,
                    last_heartbeat_at=worker.last_heartbeat_at,
                    lease_expires_at=worker.lease_expires_at,
                    assignment_generation=worker.assignment_generation,
                    last_error=worker.last_error,
                    created_at=now,
                    updated_at=now,
                )
            )
        else:
            record.assigned_job_id = worker.assigned_job_id
            record.status = worker.status
            record.last_heartbeat_at = worker.last_heartbeat_at
            record.lease_expires_at = worker.lease_expires_at
            record.assignment_generation = worker.assignment_generation
            record.last_error = worker.last_error
            record.updated_at = now

    def expired_workers(self, now: float) -> list[WorkerState]:
        statement = select(CaptureWorkerRecord).where(
            CaptureWorkerRecord.assigned_job_id.is_not(None),
            CaptureWorkerRecord.lease_expires_at.is_not(None),
            CaptureWorkerRecord.lease_expires_at < now,
            CaptureWorkerRecord.assigned_job_id.in_(
                select(CaptureJobRecord.id).where(CaptureJobRecord.processing_mode == "canvas")
            ),
        )
        return [self._to_worker(row) for row in self.session.scalars(statement)]

    def _to_retry(self, record: CaptureFrameRetryRecord) -> FrameRetryState:
        return FrameRetryState(
            timestamp=record.timestamp,
            attempt_count=record.attempt_count,
            last_failure_reason=record.last_failure_reason,
            failure_category=cast(FailureCategory | None, record.failure_category),
            next_retry_at=record.next_retry_at,
            retryable=record.retryable,
            exhausted=record.exhausted,
            updated_at=record.updated_at,
        )

    def retry_states(self, job_id: str) -> list[FrameRetryState]:
        statement = (
            select(CaptureFrameRetryRecord)
            .where(CaptureFrameRetryRecord.job_id == job_id)
            .order_by(CaptureFrameRetryRecord.timestamp.asc())
        )
        return [self._to_retry(row) for row in self.session.scalars(statement)]

    def get_retry_state(self, job_id: str, timestamp: int) -> FrameRetryState | None:
        record = self.session.get(CaptureFrameRetryRecord, (job_id, timestamp))
        return self._to_retry(record) if record is not None else None

    def upsert_retry_state(self, job_id: str, state: FrameRetryState) -> None:
        record = self.session.get(CaptureFrameRetryRecord, (job_id, state.timestamp))
        if record is None:
            self.session.add(
                CaptureFrameRetryRecord(
                    job_id=job_id,
                    timestamp=state.timestamp,
                    attempt_count=state.attempt_count,
                    last_failure_reason=state.last_failure_reason,
                    failure_category=state.failure_category,
                    next_retry_at=state.next_retry_at,
                    retryable=state.retryable,
                    exhausted=state.exhausted,
                    updated_at=state.updated_at,
                )
            )
        else:
            record.attempt_count = state.attempt_count
            record.last_failure_reason = state.last_failure_reason
            record.failure_category = state.failure_category
            record.next_retry_at = state.next_retry_at
            record.retryable = state.retryable
            record.exhausted = state.exhausted
            record.updated_at = state.updated_at

    def delete_retry_state(self, job_id: str, timestamp: int) -> None:
        record = self.session.get(CaptureFrameRetryRecord, (job_id, timestamp))
        if record is not None:
            self.session.delete(record)

    def create_pairing_request(
        self,
        *,
        request_id: str,
        installation_id: str,
        secret_hash: str,
        label: str | None,
        created_at: float,
        expires_at: float,
    ) -> CapturePairingRequestRecord:
        record = CapturePairingRequestRecord(
            id=request_id,
            installation_id=installation_id,
            secret_hash=secret_hash,
            status="pending",
            label=label,
            created_at=created_at,
            expires_at=expires_at,
            decided_at=None,
        )
        self.session.add(record)
        return record

    def get_pairing_request(self, request_id: str) -> CapturePairingRequestRecord | None:
        return self.session.get(CapturePairingRequestRecord, request_id)

    def to_pairing_request_view(self, record: CapturePairingRequestRecord) -> PairingRequestView:
        return PairingRequestView(
            request_id=record.id,
            installation_id=record.installation_id,
            label=record.label,
            status=cast(PairingRequestStatus, record.status),
            created_at=record.created_at,
            expires_at=record.expires_at,
            decided_at=record.decided_at,
        )

    def list_pending_pairing_requests(self, now: float) -> list[PairingRequestView]:
        statement = (
            select(CapturePairingRequestRecord)
            .where(CapturePairingRequestRecord.status == "pending")
            .order_by(CapturePairingRequestRecord.created_at.desc())
        )
        results: list[PairingRequestView] = []
        for record in self.session.scalars(statement):
            if record.expires_at <= now:
                record.status = "expired"
                continue
            results.append(self.to_pairing_request_view(record))
        return results

    def list_installations(self) -> list[CaptureInstallationRecord]:
        return list(
            self.session.scalars(
                select(CaptureInstallationRecord).order_by(
                    CaptureInstallationRecord.created_at.desc()
                )
            )
        )

    def get_installation(self, installation_id: str) -> CaptureInstallationRecord | None:
        return self.session.get(CaptureInstallationRecord, installation_id)

    def list_all_workers(self) -> list[WorkerState]:
        statement = select(CaptureWorkerRecord).order_by(
            CaptureWorkerRecord.installation_id.asc(),
            CaptureWorkerRecord.worker_id.asc(),
        )
        return [self._to_worker(row) for row in self.session.scalars(statement)]

    def installation_status(self, record: CaptureInstallationRecord) -> InstallationStatus:
        return cast(InstallationStatus, record.status)


class CaptureRepository:
    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self.sessions = sessions

    @contextmanager
    def transaction(self) -> Iterator[CaptureTransaction]:
        # Serialize job mutations across workers, including filesystem publication.
        with self.sessions() as session, session.begin():
            session.execute(text("BEGIN IMMEDIATE"))
            yield CaptureTransaction(session)
