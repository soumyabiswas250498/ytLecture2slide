"""Persistent deployment gate; queue preference remains untouched across maintenance."""

from sqlalchemy.orm import Session

from app.infrastructure.models import AppSettingRecord

MAINTENANCE_KEY = "deployment_maintenance"


def maintenance_active(session: Session) -> bool:
    row = session.get(AppSettingRecord, MAINTENANCE_KEY)
    return row is not None and row.value_json == "true"


def set_maintenance(session: Session, active: bool) -> None:
    row = session.get(AppSettingRecord, MAINTENANCE_KEY)
    if row is None:
        row = AppSettingRecord(key=MAINTENANCE_KEY)
        session.add(row)
    row.value_json = "true" if active else "false"
