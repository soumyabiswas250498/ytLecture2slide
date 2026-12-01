"""Durable administrator sessions bound to the configured administrator secret."""

import hashlib
import hmac
import secrets
import time

from sqlalchemy import delete
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.infrastructure.admin_session_models import AdminSessionRecord


class AdminSessionStore:
    def __init__(self, sessions: sessionmaker[Session], settings: Settings) -> None:
        self.sessions = sessions
        self.settings = settings

    @staticmethod
    def _hash(value: str) -> str:
        return hashlib.sha256(value.encode()).hexdigest()

    def _fingerprint(self) -> str:
        secret = self.settings.capture_admin_token
        return hmac.new(
            secret.get_secret_value().encode() if secret else b"",
            b"ytLecture2slide administrator sessions v1",
            hashlib.sha256,
        ).hexdigest()

    def prune(self) -> None:
        with self.sessions.begin() as session:
            session.execute(
                delete(AdminSessionRecord).where(
                    (AdminSessionRecord.expires_at <= time.time())
                    | (AdminSessionRecord.secret_fingerprint != self._fingerprint())
                )
            )

    def create(self, ttl_seconds: int) -> str:
        session_id = secrets.token_urlsafe(32)
        with self.sessions.begin() as session:
            session.execute(
                delete(AdminSessionRecord).where(
                    (AdminSessionRecord.expires_at <= time.time())
                    | (AdminSessionRecord.secret_fingerprint != self._fingerprint())
                )
            )
            session.add(
                AdminSessionRecord(
                    digest=self._hash(session_id),
                    secret_fingerprint=self._fingerprint(),
                    expires_at=time.time() + ttl_seconds,
                )
            )
        return session_id

    def is_valid(self, session_id: str | None) -> bool:
        if not session_id or not self.settings.capture_admin_token:
            return False
        with self.sessions.begin() as session:
            record = session.get(AdminSessionRecord, self._hash(session_id))
            if record is None:
                return False
            if record.expires_at <= time.time() or not hmac.compare_digest(
                record.secret_fingerprint, self._fingerprint()
            ):
                session.delete(record)
                return False
            return True

    def revoke(self, session_id: str | None) -> None:
        if session_id:
            with self.sessions.begin() as session:
                session.execute(
                    delete(AdminSessionRecord).where(
                        AdminSessionRecord.digest == self._hash(session_id)
                    )
                )
