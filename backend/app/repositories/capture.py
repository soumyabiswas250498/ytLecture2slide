"""Transactional SQLite persistence for isolated extension jobs."""

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from app.domain.capture import CaptureError, CaptureFrame, CaptureJob
from app.infrastructure.capture_models import (
    CaptureFrameRecord,
    CaptureInstallationRecord,
    CaptureJobRecord,
)


class CaptureTransaction:
    def __init__(self, session: Session) -> None:
        self.session = session

    def owner(self, token_hash: str) -> str:
        owner = self.session.scalar(
            select(CaptureInstallationRecord.id).where(
                CaptureInstallationRecord.token_hash == token_hash
            )
        )
        if owner is None:
            raise CaptureError("Invalid extension credential", 401)
        return owner

    def register(self, installation_id: str, token_hash: str) -> None:
        record = self.session.get(CaptureInstallationRecord, installation_id)
        if record is None:
            self.session.add(CaptureInstallationRecord(id=installation_id, token_hash=token_hash))
        else:
            record.token_hash = token_hash

    def jobs(self, owner: str | None = None) -> list[CaptureJob]:
        statement = select(CaptureJobRecord)
        if owner is not None:
            statement = statement.where(CaptureJobRecord.owner_id == owner)
        return [
            CaptureJob.model_validate_json(record.payload)
            for record in self.session.scalars(statement)
        ]

    def job(self, owner: str, job_id: str) -> CaptureJob:
        record = self.session.get(CaptureJobRecord, job_id)
        if record is None or record.owner_id != owner:
            raise CaptureError("Capture job not found", 404)
        return CaptureJob.model_validate_json(record.payload)

    def save(self, owner: str, job: CaptureJob) -> None:
        record = self.session.get(CaptureJobRecord, job.id)
        if record is None:
            self.session.add(
                CaptureJobRecord(
                    id=job.id,
                    owner_id=owner,
                    request_id=str(job.request.request_id),
                    payload=job.model_dump_json(),
                )
            )
        else:
            record.payload = job.model_dump_json()

    def frames(self, job_id: str) -> list[CaptureFrame]:
        return [
            CaptureFrame.model_validate_json(row.payload)
            for row in self.session.scalars(
                select(CaptureFrameRecord).where(CaptureFrameRecord.job_id == job_id)
            )
        ]

    def add_frame(self, job_id: str, frame: CaptureFrame) -> None:
        self.session.add(
            CaptureFrameRecord(
                job_id=job_id, timestamp=frame.timestamp, payload=frame.model_dump_json()
            )
        )


class CaptureRepository:
    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self.sessions = sessions

    @contextmanager
    def transaction(self) -> Iterator[CaptureTransaction]:
        # Serialize job mutations across workers, including filesystem publication.
        with self.sessions() as session, session.begin():
            session.execute(text("BEGIN IMMEDIATE"))
            yield CaptureTransaction(session)
