"""Operator CLI regressions use mocked HTTP, without mutating deployed jobs."""

import json
import runpy
from collections.abc import Callable
from pathlib import Path
from typing import cast
from unittest.mock import MagicMock

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "stream_control.py"


@pytest.mark.parametrize("legacy_flag", [[], ["--authorized"]])
def test_create_without_confirmation_flag(
    monkeypatch: pytest.MonkeyPatch, legacy_flag: list[str]
) -> None:
    connection = MagicMock()
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = 200
    response.read.return_value = b'{"status":"queued"}'
    monkeypatch.setattr("http.client.HTTPConnection", lambda *args, **kwargs: connection)
    monkeypatch.setenv("CAPTURE_ADMIN_TOKEN", "test-admin-token")
    monkeypatch.setattr("sys.argv", [str(SCRIPT), "create", "KJ0OdCpIcZ4", "Lecture", *legacy_flag])
    main = cast(Callable[[], None], runpy.run_path(str(SCRIPT))["main"])
    main()
    call = connection.request.call_args
    assert call.args == ("POST", "/api/v1/stream/jobs")
    assert json.loads(call.kwargs["body"])["authorized"] is True
    assert call.kwargs["headers"]["Authorization"] == "Bearer test-admin-token"
    connection.close.assert_called_once()


def test_conflict_displays_backend_reason(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    connection = MagicMock()
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = 409
    response.read.return_value = json.dumps(
        {
            "error": {
                "code": "capture_error",
                "message": "Video already has an unfinished stream job",
            }
        }
    ).encode()
    monkeypatch.setattr("http.client.HTTPConnection", lambda *args, **kwargs: connection)
    monkeypatch.setenv("CAPTURE_ADMIN_TOKEN", "test-admin-token")
    monkeypatch.setattr("sys.argv", [str(SCRIPT), "create", "KJ0OdCpIcZ4", "Lecture"])
    main = cast(Callable[[], None], runpy.run_path(str(SCRIPT))["main"])
    with pytest.raises(SystemExit, match="1"):
        main()
    error = capsys.readouterr().err
    assert "409: Video already has an unfinished stream job" in error
    assert "test-admin-token" not in error


def test_unstructured_server_errors_do_not_expose_response() -> None:
    formatter = cast(Callable[[int, bytes], str], runpy.run_path(str(SCRIPT))["backend_error"])
    assert "secret" not in formatter(500, b"private server traceback secret")
    assert "secret" not in formatter(500, b'{"error":{"code":"internal_error","message":"secret"}}')


def test_receipt_uses_authenticated_read_only_verification(monkeypatch: pytest.MonkeyPatch) -> None:
    connection = MagicMock()
    response = connection.getresponse.return_value.__enter__.return_value
    response.status = 200
    response.read.return_value = b'{"id":"durable","size":123}'
    monkeypatch.setattr("http.client.HTTPConnection", lambda *args, **kwargs: connection)
    monkeypatch.setenv("CAPTURE_ADMIN_TOKEN", "test-admin-token")
    job = "b0804a37-114e-4d21-bd69-b7dc053426bf"
    monkeypatch.setattr("sys.argv", [str(SCRIPT), "receipt", job])
    main = cast(Callable[[], None], runpy.run_path(str(SCRIPT))["main"])
    main()
    call = connection.request.call_args
    assert call.args == ("GET", f"/api/v1/stream/jobs/{job}/media")
    assert call.kwargs["headers"]["Authorization"] == "Bearer test-admin-token"


def test_processing_durations_are_hhmmss() -> None:
    formatter = cast(Callable[[object], object], runpy.run_path(str(SCRIPT))["display_durations"])
    assert formatter(
        {
            "processing": {"duration": 3661.5},
            "progress": {"overall_elapsed_seconds": 65, "estimated_remaining_seconds": None},
            "created_at": 99,
        }
    ) == {
        "processing": {"duration": "01:01:01"},
        "progress": {"overall_elapsed_seconds": "00:01:05", "estimated_remaining_seconds": None},
        "created_at": 99,
    }
