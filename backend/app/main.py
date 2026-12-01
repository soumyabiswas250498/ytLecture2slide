import logging
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.capture import router as capture_router
from app.api.capture_dashboard import router as capture_dashboard_router
from app.api.channels import router as channels_router
from app.api.health import router as health_router
from app.api.pdfs import router as pdfs_router
from app.api.pipeline import router as pipeline_router
from app.api.settings import router as settings_router
from app.api.stream import router as stream_router
from app.api.videos import discovery_router, videos_router
from app.core.access import AccessProtection
from app.core.config import Settings
from app.core.errors import register_error_handlers
from app.core.logging import configure_logging
from app.core.security import _PairingRateLimiter
from app.infrastructure.database import check_database, create_database_engine, session_factory
from app.infrastructure.pdf_generator import PyMuPdfGenerator
from app.infrastructure.storage import Storage
from app.infrastructure.youtube_client import YouTubeApiClient
from app.repositories.admin_sessions import AdminSessionStore
from app.repositories.capture import CaptureRepository
from app.repositories.pdfs import PdfRepository
from app.repositories.settings import SettingsRepository
from app.repositories.stream import StreamRepository
from app.repositories.videos import VideoRepository
from app.services.capture import CaptureService
from app.services.exclusion import VideoExclusionService
from app.services.pdfs import PdfService
from app.services.stream import StreamService
from app.services.stream_processing import StreamProcessingService
from app.services.stream_upload import StreamUploadService


def create_app(settings: Settings | None = None) -> FastAPI:
    config = settings if settings is not None else Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        storage = Storage.from_settings(config)
        storage.initialize()
        configure_logging(config.log_level, storage.logs)
        assert config.database_path is not None
        engine = create_database_engine(config.database_path)
        try:
            check_database(engine)
            sessions = session_factory(engine)
            if inspect(engine).has_table("admin_sessions"):
                AdminSessionStore(sessions, config).prune()
            app.state.youtube_client = (
                YouTubeApiClient(
                    config.youtube_api_key,
                    quota_limit=config.discovery_quota_limit,
                    search_quota_limit=config.discovery_search_quota_limit,
                )
                if config.youtube_api_key
                else None
            )
            app.state.engine = engine
            app.state.sessions = sessions
            app.state.maintenance_ready = inspect(engine).has_table("app_settings")
            app.state.storage = storage
            video_repo = VideoRepository(sessions)
            app.state.exclusion_service = VideoExclusionService(
                settings_repo=SettingsRepository(sessions),
                video_repo=video_repo,
                lock=threading.RLock(),
            )
            app.state.pdf_service = PdfService(
                videos=video_repo,
                repository=PdfRepository(sessions),
                settings=config,
                media_lock=threading.RLock(),
            )
            app.state.capture_service = CaptureService(
                CaptureRepository(sessions),
                config,
                PyMuPdfGenerator(),
                videos=video_repo,
                pdfs=PdfRepository(sessions),
                exclusion=app.state.exclusion_service,
            )
            app.state.stream_service = StreamService(StreamRepository(sessions), config)
            app.state.stream_upload_service = StreamUploadService(app.state.stream_service)
            app.state.stream_processing_service = StreamProcessingService(
                app.state.stream_upload_service, app.state.capture_service
            )
            app.state.capture_service.stream_processing = app.state.stream_processing_service
            if inspect(engine).has_table("app_settings"):
                app.state.capture_service.load_dashboard_settings()
            if inspect(engine).has_table("capture_jobs") and inspect(engine).has_table(
                "capture_workers"
            ):
                app.state.stream_upload_service.recover()
                app.state.stream_service.recover()
                app.state.capture_service.recover_on_startup()
                app.state.stream_processing_service.start()
            logging.getLogger("app").info("Application started")
            yield
        finally:
            if hasattr(app.state, "stream_processing_service"):
                app.state.stream_processing_service.shutdown()
            if hasattr(app.state, "capture_service"):
                app.state.capture_service.shutdown()
            if getattr(app.state, "youtube_client", None) is not None:
                app.state.youtube_client.close()
            engine.dispose()
            logging.getLogger("app").info("Database connections closed")

    app = FastAPI(
        title="ytLecture2slide",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = config
    app.state.login_limiter = _PairingRateLimiter(max_requests=30)
    app.add_middleware(AccessProtection, application=app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-CSRF-Protection"],
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=config.trusted_hosts)
    register_error_handlers(app)
    app.include_router(stream_router)
    app.include_router(capture_router)
    app.include_router(capture_dashboard_router)
    app.include_router(pipeline_router)
    app.include_router(pdfs_router)
    app.include_router(health_router)
    app.include_router(settings_router)
    app.include_router(channels_router)
    app.include_router(videos_router)
    app.include_router(discovery_router)
    return app
