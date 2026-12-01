"""Minimal authenticated stream operator CLI; never stores administrator credentials."""

import argparse
import getpass
import json
import os
import sys
from contextlib import closing
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID, uuid4

# Keep the standalone CLI usable without installing the backend or importing its frameworks.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.domain.time_format import format_timestamp


def backend_error(status: int, raw: bytes) -> str:
    """Expose bounded application errors; suppress arbitrary server/proxy bodies."""
    fallback = f"Backend HTTP {status}; verify authentication and job state"
    try:
        payload: object = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return fallback
    if not isinstance(payload, dict):
        return fallback
    error = payload.get("error")
    if not isinstance(error, dict) or error.get("code") != "capture_error":
        return fallback
    message = error.get("message")
    if not isinstance(message, str) or not 1 <= len(message) <= 1000:
        return fallback
    message = " ".join(message.split())
    if not message.isprintable():
        return fallback
    return f"Backend HTTP {status}: {message}"


def display_durations(value: object) -> object:
    """Render known duration measurements while leaving API timestamps intact."""
    duration_keys = {
        "stage_elapsed_seconds",
        "overall_elapsed_seconds",
        "estimated_remaining_seconds",
        "duration",
    }
    if isinstance(value, list):
        return [display_durations(item) for item in value]
    if not isinstance(value, dict):
        return value
    result: dict[str, object] = {}
    for key, item in value.items():
        if key in duration_keys and isinstance(item, (int, float)):
            result[str(key)] = format_timestamp(item)
        else:
            result[str(key)] = display_durations(item)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--backend", default=os.getenv("STREAM_BACKEND_URL", "http://127.0.0.1:8080")
    )
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create")
    create.add_argument("video_id")
    create.add_argument("title")
    create.add_argument("--authorized", action="store_true", help=argparse.SUPPRESS)
    create.add_argument("--request-id", type=UUID, default=None)
    queue = commands.add_parser("queue")
    queue.add_argument("state", choices=["running", "paused", "status"])
    control = commands.add_parser("control")
    control.add_argument("job_id", type=UUID)
    control.add_argument("action", choices=["start", "pause", "resume", "cancel", "retry"])
    commands.add_parser("jobs")
    status = commands.add_parser("status", help="Show persisted processing progress and errors")
    status.add_argument("job_id", type=UUID)
    regenerate = commands.add_parser("regenerate", help="Regenerate PDF from stored screenshots")
    regenerate.add_argument("job_id", type=UUID)
    receipt = commands.add_parser("receipt", help="Verify durable backend video and show receipt")
    receipt.add_argument("job_id", type=UUID)
    capacity = commands.add_parser("capacity")
    capacity.add_argument("workers", type=int, choices=range(1, 5))
    args = parser.parse_args()
    parsed = urlparse(args.backend)
    if (
        parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
        or not (
            parsed.scheme == "https"
            or parsed.scheme == "http"
            and parsed.hostname in {"localhost", "127.0.0.1"}
        )
    ):
        parser.error("Backend must be an HTTPS or loopback HTTP origin")
    token = os.getenv("CAPTURE_ADMIN_TOKEN") or getpass.getpass("Backend administrator token: ")
    if not token:
        parser.error("Administrator token required")

    def request(method: str, path: str, payload: object = None) -> object:
        data = json.dumps(payload).encode() if payload is not None else None
        connection_type = HTTPSConnection if parsed.scheme == "https" else HTTPConnection
        with closing(connection_type(parsed.hostname or "", parsed.port, timeout=20)) as connection:
            connection.request(
                method,
                "/api/v1" + path,
                body=data,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            with connection.getresponse() as response:
                if not 200 <= response.status < 300:
                    raise ValueError(backend_error(response.status, response.read(8192)))
                result: object = json.load(response)
                return result

    try:
        if args.command == "create":
            result = request(
                "POST",
                "/stream/jobs",
                {
                    "request_id": str(args.request_id or uuid4()),
                    "youtube_video_id": args.video_id,
                    "title": args.title,
                    "authorized": True,
                },
            )
        elif args.command == "queue":
            result = (
                request("GET", "/stream/queue")
                if args.state == "status"
                else request("PUT", "/stream/queue", {"running": args.state == "running"})
            )
        elif args.command == "control":
            result = request("POST", f"/stream/jobs/{args.job_id}/{args.action}")
        elif args.command == "status":
            result = request("GET", f"/stream/jobs/{args.job_id}")
        elif args.command == "regenerate":
            result = request("POST", f"/capture/jobs/{args.job_id}/pdf")
        elif args.command == "receipt":
            result = request("GET", f"/stream/jobs/{args.job_id}/media")
        elif args.command == "capacity":
            current = request("GET", "/capture/admin/settings")
            if not isinstance(current, dict):
                raise ValueError("Invalid backend settings response")
            current["concurrent_videos"] = args.workers
            result = request("PUT", "/capture/admin/settings", current)
        else:
            result = request("GET", "/stream/jobs?limit=200")
        print(json.dumps(display_durations(result), indent=2))
    except (OSError, HTTPException, ValueError) as error:
        print(f"Request failed: {error}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
