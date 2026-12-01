"""Deny-by-default HTTP boundary, including legacy routes and future endpoints."""

from fastapi import FastAPI
from fastapi.security import HTTPAuthorizationCredentials
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.routing import compile_path
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.errors import error_response
from app.core.security import require_admin
from app.domain.capture import CaptureError
from app.repositories.maintenance import maintenance_active

PUBLIC_ROUTES = {
    ("GET", "/api/v1/health"),
    ("GET", "/api/v1/ready"),
    ("GET", "/api/v1/capture/admin/session"),
    ("POST", "/api/v1/capture/admin/session"),
    ("POST", "/api/v1/capture/pairing/requests"),
    ("POST", "/api/v1/capture/pairing/requests/{request_id}/poll"),
}
WORKER_ROUTES = {
    ("PUT", "/api/v1/stream/availability"),
    ("GET", "/api/v1/capture/health"),
    ("POST", "/api/v1/capture/workers/register"),
    ("GET", "/api/v1/capture/workers"),
    ("POST", "/api/v1/capture/workers/{worker_id}/heartbeat"),
    ("POST", "/api/v1/stream/workers/{worker_id}/claim"),
    ("GET", "/api/v1/stream/workers/{worker_id}/jobs/{job_id}/instructions"),
    ("POST", "/api/v1/stream/workers/{worker_id}/jobs/{job_id}/reports"),
    ("PUT", "/api/v1/stream/workers/{worker_id}/jobs/{job_id}/media"),
}


_PUBLIC_PATTERNS = [(method, compile_path(path)[0]) for method, path in PUBLIC_ROUTES]
_WORKER_PATTERNS = [(method, compile_path(path)[0]) for method, path in WORKER_ROUTES]


def route_policy(method: str, path: str) -> str:
    for candidate_method, pattern in _PUBLIC_PATTERNS:
        if method == candidate_method and pattern.fullmatch(path):
            return "public"
    for candidate_method, pattern in _WORKER_PATTERNS:
        if method == candidate_method and pattern.fullmatch(path):
            return "installation"
    return "administrator"


class AccessProtection:
    def __init__(self, app: ASGIApp, *, application: FastAPI) -> None:
        self.app = app
        self.application = application

    def check_maintenance(self, request: Request) -> None:
        if (
            request.method not in {"GET", "HEAD", "OPTIONS"}
            and request.url.path != "/api/v1/capture/admin/session"
            and getattr(self.application.state, "maintenance_ready", False)
        ):
            with self.application.state.sessions() as session:
                if maintenance_active(session):
                    raise CaptureError("Deployment maintenance; retry after completion", 503)

    def authorize(self, request: Request) -> None:
        policy = route_policy(request.method, request.url.path)
        if policy == "public":
            self.check_maintenance(request)
            return
        authorization = request.headers.get("authorization", "").split(" ", 1)
        credential = (
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=authorization[1])
            if len(authorization) == 2 and authorization[0].lower() == "bearer"
            else None
        )
        if policy == "installation":
            if credential is None:
                raise CaptureError("Extension credential required", 401)
            self.application.state.capture_service.authenticate(credential.credentials)
            return
        require_admin(request, credential)
        self.check_maintenance(request)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)

        async def protected_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [
                    (key, value)
                    for key, value in message["headers"]
                    if key.lower() != b"cache-control"
                ]
                headers.extend(
                    [
                        (b"cache-control", b"no-store, private"),
                        (b"x-content-type-options", b"nosniff"),
                        (b"x-frame-options", b"SAMEORIGIN"),
                        (b"referrer-policy", b"same-origin"),
                    ]
                )
                message["headers"] = headers
            await send(message)

        try:
            await run_in_threadpool(self.authorize, request)
        except CaptureError as exc:
            await error_response(exc.status_code, "capture_error", str(exc))(
                scope, receive, protected_send
            )
            return
        await self.app(scope, receive, protected_send)
