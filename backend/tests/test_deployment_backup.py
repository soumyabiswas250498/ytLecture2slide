import os
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from app.infrastructure.deployment_backup import backup, restore, verify


@pytest.fixture
def source(tmp_path: Path) -> tuple[Path, Path]:
    storage = tmp_path / "storage"
    (storage / "database").mkdir(parents=True)
    with closing(sqlite3.connect(storage / "database/app.db")) as db:
        db.execute("CREATE TABLE retained (value TEXT)")
        db.execute("INSERT INTO retained VALUES ('pairing-and-history')")
        db.commit()
    (storage / "pdfs").mkdir()
    (storage / "pdfs/history.pdf").write_bytes(b"retained-media")
    config = tmp_path / "production.env"
    config.write_text("test-only-private-config")
    return storage, config


def test_backup_restore_round_trip_and_permissions(
    source: tuple[Path, Path], tmp_path: Path
) -> None:
    storage, config = source
    bundle = tmp_path / "backup"
    # A live SQLite WAL connection proves snapshot includes committed WAL data.
    with closing(sqlite3.connect(storage / "database/app.db")) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("INSERT INTO retained VALUES ('wal-commit')")
        db.commit()
        backup(storage, bundle, [config], offline=True)
    verify(bundle)
    destination = tmp_path / "isolated"
    restore(bundle, destination)
    assert (destination / "config/production.env").read_bytes() == config.read_bytes()
    assert (destination / "data/pdfs/history.pdf").read_bytes() == b"retained-media"
    with closing(sqlite3.connect(destination / "data/database/app.db")) as db:
        assert db.execute("SELECT value FROM retained").fetchall() == [
            ("pairing-and-history",),
            ("wal-commit",),
        ]
    assert bundle.stat().st_mode & 0o077 == 0
    assert all(p.stat().st_mode & 0o077 == 0 for p in bundle.rglob("*") if p.is_file())
    assert (storage / "pdfs/history.pdf").read_bytes() == b"retained-media"


def test_corruption_refuses_restore(source: tuple[Path, Path], tmp_path: Path) -> None:
    storage, config = source
    bundle = tmp_path / "backup"
    backup(storage, bundle, [config], offline=True)
    (bundle / "data/pdfs/history.pdf").write_bytes(b"corrupted")
    with pytest.raises(ValueError, match="checksum"):
        restore(bundle, tmp_path / "isolated")
    assert not (tmp_path / "isolated").exists()


def test_refuses_existing_restore_and_unsafe_backup(
    source: tuple[Path, Path], tmp_path: Path
) -> None:
    storage, config = source
    with pytest.raises(ValueError, match="offline"):
        backup(storage, tmp_path / "backup", [config], offline=False)
    with pytest.raises(ValueError, match="outside"):
        backup(storage, storage / "backup", [config], offline=True)
    with pytest.raises(ValueError, match="relative"):
        backup(storage, tmp_path / "backup", [config], "../production.env", offline=True)
    bundle = tmp_path / "backup"
    backup(storage, bundle, [config], offline=True)
    with pytest.raises(ValueError, match="not exist"):
        restore(bundle, storage)
    os.symlink(config, storage / "secret-link")
    with pytest.raises(ValueError, match="regular"):
        backup(storage, tmp_path / "other", [config], offline=True)


def test_invalid_database_never_publishes(source: tuple[Path, Path], tmp_path: Path) -> None:
    storage, config = source
    (storage / "database/app.db").write_bytes(b"not sqlite")
    with pytest.raises(sqlite3.DatabaseError):
        backup(storage, tmp_path / "backup", [config], offline=True)
    assert not (tmp_path / "backup").exists()
    assert not list(tmp_path.glob("*.pending"))
