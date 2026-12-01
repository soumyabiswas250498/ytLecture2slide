"""Local operator CLI for a durable gate and conservative processing drain checks."""

import argparse
import json

from sqlalchemy import select

from app.core.config import Settings
from app.infrastructure.capture_models import CaptureJobRecord
from app.infrastructure.database import create_database_engine, session_factory
from app.repositories.maintenance import maintenance_active, set_maintenance
from app.repositories.stream import StreamRepository


def idle(repository: StreamRepository) -> bool:
    with repository.stream_transaction() as tx:
        if not maintenance_active(tx.session):
            raise ValueError("Maintenance gate must be active before drain verification")
        for row in tx.session.scalars(select(CaptureJobRecord)):
            payload = json.loads(row.payload)
            if row.lease_expires_at is not None:
                return False
            if row.status in {
                "preparing",
                "downloading",
                "downloaded",
                "uploading",
                "uploaded",
                "validating",
                "extracting",
                "generating_pdf",
                "assigned",
                "capturing",
            }:
                return False
            if row.processing_mode == "stream":
                if row.status == "retrying" and payload.get("receipt_id"):
                    return False
                if row.status == "completed" and not payload.get("video_cleaned", False):
                    return False
        return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["begin", "idle", "end"])
    args = parser.parse_args()
    settings = Settings()
    assert settings.database_path is not None
    engine = create_database_engine(settings.database_path)
    repository = StreamRepository(session_factory(engine))
    try:
        if args.command == "idle":
            if not idle(repository):
                parser.exit(2, "Deployment drain incomplete; no update permitted\n")
        else:
            with repository.stream_transaction() as tx:
                set_maintenance(tx.session, args.command == "begin")
        print(f"maintenance {args.command}: verified")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
