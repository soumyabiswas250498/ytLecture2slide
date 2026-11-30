"""Explicit administrator credentials for pre-authentication API regression tests."""

from fastapi.testclient import TestClient
from pydantic import SecretStr

TEST_ADMIN_TOKEN = "test-only-admin-token-with-32-characters"


def admin_headers(client: TestClient) -> dict[str, str]:
    settings = client.app.state.settings  # type: ignore[attr-defined]
    if settings.capture_admin_token is None:
        settings.capture_admin_token = SecretStr(TEST_ADMIN_TOKEN)
    return {"Authorization": f"Bearer {settings.capture_admin_token.get_secret_value()}"}
