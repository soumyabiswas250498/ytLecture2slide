"""Phase 9.5A: route-wide access control and durable session regressions."""

import hashlib
import time
from uuid import uuid4

import pytest
from auth_helpers import TEST_ADMIN_TOKEN
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select, update

from app.core.access import PUBLIC_ROUTES, WORKER_ROUTES, route_policy
from app.core.config import Settings
from app.infrastructure.admin_session_models import AdminSessionRecord
from app.main import create_app

LOGIN = "/api/v1/capture/admin/session"
COOKIE = "ytl2s_admin_session"
CSRF = {"X-CSRF-Protection": "1"}


@pytest.fixture
def secured(migrated_client: TestClient) -> TestClient:
    migrated_client.app.state.settings.capture_admin_token = SecretStr(TEST_ADMIN_TOKEN)  # type: ignore[attr-defined]
    return migrated_client


def login(client: TestClient) -> str:
    response = client.post(LOGIN, json={"token": TEST_ADMIN_TOKEN}, headers=CSRF)
    assert response.status_code == 200
    return client.cookies[COOKIE]


def test_every_protected_endpoint_rejects_before_validation(secured: TestClient) -> None:
    paths = secured.app.openapi()["paths"]  # type: ignore[attr-defined]
    for method, path in PUBLIC_ROUTES | WORKER_ROUTES:
        assert method.lower() in paths[path]
    for path, operations in paths.items():
        for method in operations:
            if route_policy(method.upper(), path) == "public":
                continue
            concrete = path
            for parameter in [
                "job_id",
                "video_id",
                "channel_id",
                "generation_id",
                "run_id",
                "installation_id",
                "request_id",
                "worker_id",
                "action",
                "timestamp",
            ]:
                concrete = concrete.replace("{" + parameter + "}", "invalid")
            response = secured.request(method.upper(), concrete)
            assert response.status_code == 401, (method, path, response.text)
            assert response.headers["cache-control"] == "no-store, private"


def test_future_routes_and_static_paths_are_closed(secured: TestClient) -> None:
    @secured.app.get("/future")  # type: ignore[attr-defined,untyped-decorator]
    def future() -> dict[str, bool]:
        return {"private": True}

    for path in [
        "/future",
        "/storage/database/app.db",
        "/.env",
        "/docs",
        "/redoc",
        "/openapi.json",
        "/api/v1/pdfs/../settings",
    ]:
        assert secured.get(path).status_code == 401
    assert secured.get(
        "/future", headers={"Authorization": f"Bearer {TEST_ADMIN_TOKEN}"}
    ).json() == {"private": True}


def test_login_rotation_expiry_csrf_logout_and_secret_change(secured: TestClient) -> None:
    assert secured.post(LOGIN, json={"token": "wrong"}).status_code == 401
    first = login(secured)
    response = secured.post(LOGIN, json={"token": TEST_ADMIN_TOKEN}, headers=CSRF)
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "max-age=604800" in cookie
    assert first != secured.cookies[COOKIE]
    assert secured.get("/api/v1/pdfs", headers={"Cookie": f"{COOKIE}={first}"}).status_code == 401
    sessions = secured.app.state.sessions  # type: ignore[attr-defined]
    with sessions() as session:
        records = list(session.scalars(select(AdminSessionRecord)))
        assert len(records) == 1
        assert records[0].digest == hashlib.sha256(secured.cookies[COOKIE].encode()).hexdigest()
        assert TEST_ADMIN_TOKEN not in repr(vars(records[0]))
    assert secured.get("/api/v1/settings/exclusion-keywords").status_code == 200
    assert (
        secured.put("/api/v1/settings/exclusion-keywords", json={"keywords": []}).status_code == 403
    )
    assert (
        secured.put(
            "/api/v1/settings/exclusion-keywords",
            json={"keywords": []},
            headers={**CSRF, "Origin": "https://evil.example"},
        ).status_code
        == 403
    )
    assert (
        secured.put(
            "/api/v1/settings/exclusion-keywords",
            json={"keywords": []},
            headers={"Authorization": "invalid"},
        ).status_code
        == 403
    )
    assert secured.delete(LOGIN, headers=CSRF).status_code == 200
    assert secured.get("/api/v1/pdfs").status_code == 401
    login(secured)
    with sessions.begin() as session:
        session.execute(update(AdminSessionRecord).values(expires_at=time.time() - 1))
    assert secured.get("/api/v1/pdfs").status_code == 401
    login(secured)
    settings: Settings = secured.app.state.settings  # type: ignore[attr-defined]
    settings.capture_admin_token = SecretStr("changed-administrator-secret-32-characters")
    assert secured.get("/api/v1/pdfs").status_code == 401


def test_session_survives_restart_and_capture_disabled(secured: TestClient) -> None:
    cookie = login(secured)
    settings: Settings = secured.app.state.settings  # type: ignore[attr-defined]
    assert not settings.capture_enabled
    with TestClient(create_app(settings)) as restarted:
        restarted.cookies.set(COOKIE, cookie)
        assert restarted.get("/api/v1/pdfs").status_code == 200


def test_rate_limit_and_https_cookie(secured: TestClient) -> None:
    for _ in range(5):
        assert secured.post(LOGIN, json={"token": "wrong"}).status_code == 401
    assert secured.post(LOGIN, json={"token": TEST_ADMIN_TOKEN}).status_code == 429
    with TestClient(create_app(secured.app.state.settings), base_url="https://testserver") as https:  # type: ignore[attr-defined]
        response = https.post(LOGIN, json={"token": TEST_ADMIN_TOKEN})
        assert response.status_code == 200
        assert "; Secure" in response.headers["set-cookie"]


def test_lan_http_opt_in_and_trusted_hosts(secured: TestClient) -> None:
    settings = secured.app.state.settings  # type: ignore[attr-defined]
    settings.app_env = "production"
    settings.trusted_hosts.append("192.168.1.20")
    with TestClient(create_app(settings), base_url="http://192.168.1.20") as lan:
        assert lan.post(LOGIN, json={"token": TEST_ADMIN_TOKEN}).status_code == 403
        settings.auth_allow_lan_http = True
        assert lan.post(LOGIN, json={"token": TEST_ADMIN_TOKEN}).status_code == 200
        assert lan.get("/api/v1/pdfs").status_code == 200
        assert lan.get("/api/v1/health", headers={"Host": "evil.example"}).status_code == 400


def test_worker_cannot_use_admin_routes_or_admin_cookie(secured: TestClient) -> None:
    settings = secured.app.state.settings  # type: ignore[attr-defined]
    settings.capture_enabled = True
    secret = "installation-bootstrap-secret-32-characters"
    created = secured.post(
        "/api/v1/capture/pairing/requests", json={"installation_id": str(uuid4()), "secret": secret}
    ).json()
    login(secured)
    request_id = created["request_id"]
    assert (
        secured.post(
            f"/api/v1/capture/admin/pairing/requests/{request_id}/approve", headers=CSRF
        ).status_code
        == 200
    )
    token = secured.post(
        f"/api/v1/capture/pairing/requests/{request_id}/poll", json={"secret": secret}
    ).json()["token"]
    worker_auth = {"Authorization": f"Bearer {token}"}
    assert secured.get("/api/v1/pdfs", headers=worker_auth).status_code == 403
    assert secured.get("/api/v1/capture/workers").status_code == 401
    assert secured.get("/api/v1/capture/workers", headers=worker_auth).status_code == 200
    assert secured.delete(LOGIN, headers=CSRF).status_code == 200
    assert secured.get("/api/v1/capture/workers", headers=worker_auth).status_code == 200
