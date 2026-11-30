"""Shared administrator authentication, CSRF checks and bounded login throttling."""

import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.domain.capture import CaptureError
from app.repositories.admin_sessions import AdminSessionStore

bearer = HTTPBearer(auto_error=False)
Credential = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


class _PairingRateLimiter:
    """In-memory sliding-window limiter for pairing and registration requests."""

    def __init__(
        self,
        *,
        window_seconds: float = 60.0,
        max_requests: int = 10,
        max_failures: int = 5,
    ) -> None:
        self._window = window_seconds
        self._max_requests = max_requests
        self._max_failures = max_failures
        self._lock = threading.Lock()
        self._requests: dict[str, deque[float]] = defaultdict(deque)
        self._failures: dict[str, deque[float]] = defaultdict(deque)
        self._last_sweep = time.monotonic()

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self._window
        while bucket and bucket[0] < cutoff:
            bucket.popleft()

    def check_and_record_request(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            if now - self._last_sweep >= self._window:
                for buckets in (self._requests, self._failures):
                    for key in list(buckets):
                        self._prune(buckets[key], now)
                        if not buckets[key]:
                            del buckets[key]
                self._last_sweep = now
            failures = self._failures[client_key]
            self._prune(failures, now)
            if len(failures) >= self._max_failures:
                raise CaptureError("Too many failed pairing attempts; try again later", 429)
            requests = self._requests[client_key]
            self._prune(requests, now)
            if len(requests) >= self._max_requests:
                raise CaptureError("Too many registration requests; try again later", 429)
            requests.append(now)

    def record_failure(self, client_key: str) -> None:
        now = time.monotonic()
        with self._lock:
            failures = self._failures[client_key]
            self._prune(failures, now)
            failures.append(now)


ADMIN_SESSION_COOKIE = "ytl2s_admin_session"


def _get_admin_sessions(request: Request) -> AdminSessionStore:
    return AdminSessionStore(request.app.state.sessions, request.app.state.settings)


def _get_login_limiter(request: Request) -> _PairingRateLimiter:
    return request.app.state.login_limiter  # type: ignore[no-any-return]


def _get_pairing_limiter(request: Request) -> _PairingRateLimiter:
    limiter: _PairingRateLimiter | None = getattr(request.app.state, "pairing_limiter", None)
    if limiter is None:
        limiter = _PairingRateLimiter()
        request.app.state.pairing_limiter = limiter
    return limiter


def _get_pairing_poll_limiter(request: Request) -> _PairingRateLimiter:
    limiter: _PairingRateLimiter | None = getattr(request.app.state, "pairing_poll_limiter", None)
    if limiter is None:
        # Four installations polling every two seconds need up to 120 calls/minute.
        # Secret failures retain the stricter five-failure lockout.
        limiter = _PairingRateLimiter(max_requests=180)
        request.app.state.pairing_poll_limiter = limiter
    return limiter


def _is_loopback_host(host: str | None) -> bool:
    if not host:
        return False
    hostname = urlsplit(f"//{host}").hostname
    return hostname in {"localhost", "127.0.0.1", "::1", "testserver"}


def _extract_origin(header_value: str) -> str | None:
    parsed = urlsplit(header_value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}"


def _check_admin_origin_and_https(request: Request) -> None:
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise CaptureError("Cross-site administrative request rejected", 403)
    if (
        request.method not in {"GET", "HEAD", "OPTIONS"}
        and request.cookies.get(ADMIN_SESSION_COOKIE)
        and request.headers.get("x-csrf-protection") != "1"
    ):
        raise CaptureError("CSRF protection header required", 403)
    settings = request.app.state.settings
    if settings.app_env == "production":
        host_header = request.headers.get("host")
        if (
            request.url.scheme == "http"
            and not _is_loopback_host(host_header)
            and not settings.auth_allow_lan_http
        ):
            raise CaptureError("HTTPS is required for remote administrative access", 403)

    origin_header = request.headers.get("origin") or request.headers.get("referer")
    if origin_header:
        origin = _extract_origin(origin_header)
        host_header = request.headers.get("host")
        same_origin = f"{request.url.scheme}://{host_header}" if host_header else None
        if origin is None or (origin not in settings.cors_origins and origin != same_origin):
            raise CaptureError("Cross-origin administrative request rejected", 403)


def _is_authenticated_admin(request: Request, credential: Credential) -> bool:
    admin_token = request.app.state.settings.capture_admin_token
    if (
        credential is not None
        and admin_token is not None
        and secrets.compare_digest(
            credential.credentials.encode(), admin_token.get_secret_value().encode()
        )
    ):
        return True
    if credential is not None:
        return False
    session_id = request.cookies.get(ADMIN_SESSION_COOKIE)
    return _get_admin_sessions(request).is_valid(session_id)


def require_admin(request: Request, credential: Credential) -> None:
    _check_admin_origin_and_https(request)
    if not _is_authenticated_admin(request, credential):
        if credential is not None:
            try:
                request.app.state.capture_service.authenticate(credential.credentials)
            except CaptureError:
                pass
            else:
                raise CaptureError("Administrator permission required", 403)
        raise CaptureError("Administrator credential required", 401)


Admin = Annotated[None, Depends(require_admin)]
