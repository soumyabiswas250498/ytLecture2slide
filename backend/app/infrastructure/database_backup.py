"""Consistent SQLite backups before a forward migration of an existing database."""

import os
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4


def backup_database(path: Path) -> Path:
    """Publish a verified backup atomically; errors prevent the migration."""
    backup_dir = path.parent / "backups"
    backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = backup_dir / f"{path.stem}.{uuid4().hex}.db"
    temporary = target.with_suffix(".tmp")
    try:
        with (
            closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)) as source,
            closing(sqlite3.connect(temporary)) as destination,
        ):
            os.chmod(temporary, 0o600)
            source.backup(destination)
            if destination.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise sqlite3.DatabaseError("Database backup failed integrity validation")
        temporary.replace(target)
    except (OSError, sqlite3.Error):
        temporary.unlink(missing_ok=True)
        raise
    return target
