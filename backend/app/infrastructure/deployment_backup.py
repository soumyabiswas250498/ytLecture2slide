"""Offline media/configuration bundles with SQLite snapshots and verified isolated restore.

Standard library only: also executable with the homelab's system Python. Stop all
application writers before backup; SQLite's backup API alone cannot snapshot media.
"""

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import stat
from contextlib import closing
from pathlib import Path, PurePosixPath
from uuid import uuid4


def files(root: Path) -> list[Path]:
    result = []
    for path in sorted(root.rglob("*")):
        mode = path.lstat().st_mode
        if stat.S_ISLNK(mode) or not (stat.S_ISREG(mode) or stat.S_ISDIR(mode)):
            raise ValueError("Bundle trees must contain only regular files and directories")
        if stat.S_ISREG(mode):
            result.append(path)
    return result


def digest(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def relative_path(value: str) -> Path:
    path = PurePosixPath(value)
    if not value or path.is_absolute() or ".." in path.parts or str(path) != value:
        raise ValueError("Expected a normalized relative bundle path")
    return Path(value)


def check_database(path: Path) -> None:
    # Published snapshots are self-contained; verification must never create WAL sidecars.
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro&immutable=1", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise ValueError("SQLite foreign key check failed")


def copy_private(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    shutil.copyfile(source, destination)
    destination.chmod(0o600)


def verify(bundle: Path) -> dict[str, object]:
    if bundle.is_symlink() or not bundle.is_dir():
        raise ValueError("Bundle must be a real directory")
    paths = files(bundle)
    manifest: object = json.loads((bundle / "manifest.json").read_text())
    if not isinstance(manifest, dict) or manifest.get("version") != 1:
        raise ValueError("Unsupported backup manifest")
    entries = manifest.get("files")
    database = manifest.get("database")
    if not isinstance(entries, dict) or not isinstance(database, str):
        raise ValueError("Invalid backup manifest")
    expected = {str(path.relative_to(bundle)) for path in paths} - {"manifest.json"}
    if set(entries) != expected:
        raise ValueError("Backup file inventory mismatch")
    for name, checksum in entries.items():
        if not isinstance(name, str) or not isinstance(checksum, str):
            raise ValueError("Invalid file manifest entry")
        if digest(bundle / relative_path(name)) != checksum:
            raise ValueError("Backup checksum mismatch")
    database_path = relative_path(database)
    if database not in entries or database_path.parts[0] != "data":
        raise ValueError("Database missing from backup inventory")
    check_database(bundle / database_path)
    return manifest


def publish(staging: Path, destination: Path) -> None:
    # Refuse existing destinations; restore never replaces a working database/media tree.
    if destination.exists() or destination.is_symlink():
        raise ValueError("Destination must not exist")
    staging.rename(destination)


def backup(
    storage: Path,
    destination: Path,
    configs: list[Path],
    database: str = "database/app.db",
    *,
    offline: bool,
) -> None:
    if not offline:
        raise ValueError("Stop all writers and explicitly confirm --offline before backup")
    if storage.is_symlink() or not storage.is_dir():
        raise ValueError("Storage must be an existing real directory")
    storage = storage.resolve()
    destination = destination.absolute()
    if destination.resolve().is_relative_to(storage):
        raise ValueError("Backup destination must be outside application storage")
    if destination.exists() or destination.is_symlink():
        raise ValueError("Destination must not exist")
    database_path = storage / relative_path(database)
    source_files = files(storage)
    if database_path not in source_files:
        raise ValueError("Database must exist inside application storage")
    if not configs or len({p.name for p in configs}) != len(configs):
        raise ValueError("Provide configuration files with distinct basenames")
    for config in configs:
        if config.is_symlink() or not config.is_file():
            raise ValueError("Configuration must be a regular file")
    staging = destination.with_name(f".{destination.name}.{uuid4().hex}.pending")
    staging.mkdir(mode=0o700, parents=True)
    try:
        snapshot = staging / "data" / database
        snapshot.parent.mkdir(mode=0o700, parents=True)
        with (
            closing(sqlite3.connect(f"{database_path.as_uri()}?mode=ro", uri=True)) as source,
            closing(sqlite3.connect(snapshot)) as target,
        ):
            snapshot.chmod(0o600)
            source.backup(target)
            target.execute("PRAGMA journal_mode=DELETE")
        excluded = {
            database_path,
            *(Path(f"{database_path}{s}") for s in ("-wal", "-shm", "-journal")),
        }
        for path in source_files:
            if path not in excluded:
                copy_private(path, staging / "data" / path.relative_to(storage))
        for config in configs:
            copy_private(config, staging / "config" / config.name)
        manifest = {
            "version": 1,
            "database": f"data/{database}",
            "files": {str(p.relative_to(staging)): digest(p) for p in files(staging)},
        }
        (staging / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        (staging / "manifest.json").chmod(0o600)
        verify(staging)
        publish(staging, destination)
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def restore(bundle: Path, destination: Path) -> None:
    verify(bundle)
    if destination.exists() or destination.is_symlink():
        raise ValueError("Restore destination must not exist; use isolated storage")
    if destination.resolve().is_relative_to(bundle.resolve()):
        raise ValueError("Restore destination must be outside the backup bundle")
    staging = destination.with_name(f".{destination.name}.{uuid4().hex}.pending")
    staging.mkdir(mode=0o700, parents=True)
    try:
        for path in files(bundle):
            copy_private(path, staging / path.relative_to(bundle))
        verify(staging)
        publish(staging, destination)
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("backup")
    create.add_argument("--storage", type=Path, required=True)
    create.add_argument("--destination", type=Path, required=True)
    create.add_argument("--config", type=Path, action="append", required=True)
    create.add_argument("--database", default="database/app.db")
    create.add_argument("--offline", action="store_true")
    validate = commands.add_parser("verify")
    validate.add_argument("bundle", type=Path)
    recover = commands.add_parser("restore")
    recover.add_argument("bundle", type=Path)
    recover.add_argument("--destination", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.command == "backup":
            backup(args.storage, args.destination, args.config, args.database, offline=args.offline)
        elif args.command == "verify":
            verify(args.bundle)
        else:
            restore(args.bundle, args.destination)
    except (OSError, sqlite3.Error, ValueError) as exc:
        # Never include config contents, database rows or arbitrary exception strings.
        parser.exit(
            1,
            f"Backup failed ({type(exc).__name__}); preserve sources and inspect inputs.\n",
        )
    print(f"{args.command}: verified successfully")


if __name__ == "__main__":
    main()
