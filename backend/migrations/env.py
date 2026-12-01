from alembic import context
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.core.config import Settings
from app.infrastructure import admin_session_models as _admin_session_models  # noqa: F401
from app.infrastructure import capture_models as _capture_models  # noqa: F401
from app.infrastructure import models as _models  # noqa: F401
from app.infrastructure.database import Base, create_database_engine
from app.infrastructure.database_backup import backup_database
from app.infrastructure.storage import Storage

settings = Settings()
assert settings.database_path is not None
target_metadata = Base.metadata

if context.is_offline_mode():
    from sqlalchemy import URL

    context.configure(
        url=URL.create("sqlite", database=str(settings.database_path)),
        target_metadata=target_metadata,
        literal_binds=True,
        render_as_batch=True,
    )
    with context.begin_transaction():
        context.run_migrations()
else:
    Storage.from_settings(settings).initialize()
    engine = create_database_engine(settings.database_path)
    try:
        with engine.connect() as connection:
            current_heads = MigrationContext.configure(connection).get_current_heads()
            expected_heads = tuple(ScriptDirectory.from_config(context.config).get_heads())
            if (
                set(current_heads) != set(expected_heads)
                and connection.exec_driver_sql(
                    "SELECT count(*) FROM sqlite_master WHERE type = 'table'"
                ).scalar_one()
                > 0
            ):
                backup_database(settings.database_path)
            # Revision inspection opens an implicit transaction. End it before Alembic
            # takes ownership, otherwise SQLite schema/version writes roll back on close.
            connection.rollback()
            context.configure(
                connection=connection, target_metadata=target_metadata, render_as_batch=True
            )
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()
