"""Serialized pull-only deployment. Run with a private, pre-provisioned application root."""

import argparse
import fcntl
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any, cast
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener


class DeploymentError(RuntimeError):
    """Action failed without exposing command output or environment secrets."""


def run(args: list[str], *, env: dict[str, str] | None = None, data: str | None = None) -> str:
    result = subprocess.run(args, env=env, input=data, text=True, capture_output=True, check=False)
    if result.returncode:
        raise DeploymentError(f"Command failed: {args[0]} (exit {result.returncode})")
    return result.stdout


def validate_release(value: Any, revision: str) -> dict[str, str]:
    if not isinstance(value, dict) or set(value) != {"revision", "backend", "frontend"}:
        raise DeploymentError("Invalid release manifest")
    if not re.fullmatch(r"[0-9a-f]{40}", revision) or value["revision"] != revision:
        raise DeploymentError("Release revision does not match tested commit")
    for component in ("backend", "frontend"):
        if not isinstance(value[component], str) or not re.fullmatch(
            rf"ghcr\.io/[a-z0-9._/-]+-{component}@sha256:[0-9a-f]{{64}}",
            value[component],
        ):
            raise DeploymentError("Expected immutable GHCR component digest")
    if value["backend"].split("-backend@")[0] != value["frontend"].split("-frontend@")[0]:
        raise DeploymentError("Image namespaces must match")
    return value


class Deployment:
    def __init__(self, root: Path, source: Path, release: dict[str, str]) -> None:
        self.root, self.source, self.release = root, source, release
        self.target = root / "releases" / release["revision"]
        self.previous = (root / "current").resolve() if (root / "current").exists() else None
        self.private = root / "production.env"
        self.env = dict(os.environ)
        self.drained = False
        self.stopped = False
        self.started = False
        self.before_schema: str | None = None

    def compose(self, directory: Path, *args: str) -> str:
        return run(
            [
                "docker",
                "compose",
                "--project-name",
                "ytlecture2slide-production",
                "--env-file",
                str(self.private),
                "--env-file",
                str(directory / "images.env"),
                "-f",
                str(directory / "compose.production.yml"),
                *args,
            ],
            env=self.env,
        )

    def config(self, directory: Path) -> dict[str, Any]:
        return cast(
            dict[str, Any],
            json.loads(self.compose(directory, "config", "--format", "json")),
        )

    def maintenance(self, directory: Path, command: str) -> None:
        self.compose(
            directory,
            "exec",
            "-T",
            "backend",
            "python",
            "-m",
            "app.infrastructure.deployment_maintenance",
            command,
        )

    def schema(self, directory: Path) -> str:
        code = (
            "import sqlite3, json; "
            "c=sqlite3.connect('file:/data/database/app.db?mode=ro',uri=True); "
            "assert c.execute('PRAGMA integrity_check').fetchall()==[('ok',)]; "
            "assert not c.execute('PRAGMA foreign_key_check').fetchall(); "
            "print(json.dumps([c.execute('SELECT version_num FROM alembic_version').fetchall(), "
            "c.execute('SELECT name,sql FROM sqlite_master "
            "WHERE sql IS NOT NULL ORDER BY name').fetchall()]))"
        )
        return self.compose(
            directory,
            "run",
            "--rm",
            "--no-deps",
            "--entrypoint",
            "python",
            "backend",
            "-c",
            code,
        ).strip()

    def prepare(self) -> None:
        if (
            self.private.is_symlink()
            or not self.private.is_file()
            or self.private.stat().st_mode & 0o077
        ):
            raise DeploymentError("production.env must be a private regular file (mode 600)")
        self.target.mkdir(parents=True, mode=0o700, exist_ok=True)
        (self.target / "deploy").mkdir(exist_ok=True)
        for name in ("compose.production.yml", "deploy/nginx-lan.conf.template"):
            shutil.copyfile(self.source / name, self.target / name)
        # Nginx runs as UID 101 and must read this non-secret bind-mounted template.
        (self.target / "deploy/nginx-lan.conf.template").chmod(0o644)
        (self.target / "images.env").write_text(
            f"BACKEND_IMAGE={self.release['backend']}\nFRONTEND_IMAGE={self.release['frontend']}\n"
        )
        (self.target / "release.json").write_text(json.dumps(self.release) + "\n")
        config = self.config(self.target)
        backend = config["services"]["backend"]
        frontend = config["services"]["frontend"]
        if backend.get("ports") or backend["platform"] != "linux/amd64":
            raise DeploymentError("Backend must be unexposed AMD64")
        if frontend["platform"] != "linux/amd64" or len(frontend["ports"]) != 1:
            raise DeploymentError("Expected one AMD64 LAN proxy")
        volume = config["volumes"]["application-data"]["name"]
        run(["docker", "volume", "inspect", volume])
        self.compose(self.target, "pull")
        for image in (self.release["backend"], self.release["frontend"]):
            details = json.loads(run(["docker", "image", "inspect", image]))[0]
            if details["Architecture"] != "amd64" or details["Os"] != "linux":
                raise DeploymentError("Pulled image architecture mismatch")
            if (
                details["Config"]["Labels"].get("org.opencontainers.image.revision")
                != self.release["revision"]
            ):
                raise DeploymentError("Pulled image revision mismatch")
        self.settings = backend["environment"]
        self.origin = self.env.get("PRODUCTION_ORIGIN") or (
            f"http://{frontend['ports'][0]['host_ip']}:{frontend['ports'][0]['published']}"
        )

    def drain_backup(self) -> None:
        assert self.previous is not None
        self.maintenance(self.previous, "begin")
        deadline = time.monotonic() + int(self.env.get("DEPLOY_DRAIN_TIMEOUT_SECONDS", "900"))
        while True:
            try:
                self.maintenance(self.previous, "idle")
                break
            except DeploymentError:
                if time.monotonic() >= deadline:
                    raise DeploymentError("Drain timeout; update aborted") from None
                time.sleep(5)
        # Close the HTTP boundary, then gracefully stop all writers; check again offline.
        self.compose(self.previous, "stop", "frontend")
        self.compose(self.previous, "stop", "backend")
        self.stopped = True
        self.compose(
            self.previous,
            "run",
            "--rm",
            "--no-deps",
            "--entrypoint",
            "python",
            "backend",
            "-m",
            "app.infrastructure.deployment_maintenance",
            "idle",
        )
        self.before_schema = self.schema(self.previous)
        backups = self.root / "backups"
        backups.mkdir(mode=0o700, exist_ok=True)
        self.bundle = backups / f"predeploy-{time.time_ns()}"
        # Backup via the existing image. All app writers are stopped; no host Docker paths guessed.
        self.compose(
            self.previous,
            "run",
            "--rm",
            "--no-deps",
            "--user",
            "0:0",
            "-v",
            f"{backups}:/backups",
            "-v",
            f"{self.root}:/configuration:ro",
            "--entrypoint",
            "python",
            "backend",
            "-m",
            "app.infrastructure.deployment_backup",
            "backup",
            "--storage",
            "/data",
            "--destination",
            f"/backups/{self.bundle.name}",
            "--offline",
            "--config",
            "/configuration/production.env",
            "--config",
            f"/configuration/releases/{self.previous.name}/compose.production.yml",
            "--config",
            f"/configuration/releases/{self.previous.name}/images.env",
            "--config",
            f"/configuration/releases/{self.previous.name}/deploy/nginx-lan.conf.template",
        )
        self.compose(
            self.previous,
            "run",
            "--rm",
            "--no-deps",
            "--user",
            "0:0",
            "-v",
            f"{backups}:/backups:ro",
            "--entrypoint",
            "python",
            "backend",
            "-m",
            "app.infrastructure.deployment_backup",
            "verify",
            f"/backups/{self.bundle.name}",
        )
        self.drained = True

    def verify(self, directory: Path) -> None:
        self.schema(directory)
        opener = build_opener(HTTPCookieProcessor())

        def request(
            path: str,
            *,
            payload: object = None,
            headers: dict[str, str] | None = None,
            method: str | None = None,
            expected: int = 200,
        ) -> bytes:
            data = json.dumps(payload).encode() if payload is not None else None
            req = Request(
                self.origin + path,
                data=data,
                method=method,
                headers={"Content-Type": "application/json", **(headers or {})},
            )
            try:
                with opener.open(req, timeout=15) as response:
                    status, body = response.status, response.read()
            except HTTPError as error:
                status, body = error.code, b""
            if status != expected:
                raise DeploymentError(
                    f"HTTP protection check failed ({status}, expected {expected})"
                )
            return cast(bytes, body)

        request("/healthz")
        request("/api/v1/ready")
        request("/api/v1/stream/queue", expected=401)
        request(
            "/api/v1/capture/admin/session",
            payload={"token": self.settings["CAPTURE_ADMIN_TOKEN"]},
        )
        request("/api/v1/stream/queue")
        request("/api/v1/capture/admin/session", method="DELETE", expected=403)
        request(
            "/api/v1/capture/admin/session",
            method="DELETE",
            headers={"Origin": "https://invalid.example", "X-CSRF-Protection": "1"},
            expected=403,
        )
        request(
            "/api/v1/capture/admin/session",
            method="DELETE",
            headers={"Origin": self.origin, "X-CSRF-Protection": "1"},
        )
        request("/api/v1/stream/queue", expected=401)
        if self.previous and self.drained:
            # Every pre-existing educational artifact must survive byte-for-byte.
            code = """
import hashlib, json
from pathlib import Path
bundle = Path('/backup')
m = json.loads((bundle / 'manifest.json').read_text())
for name, expected in m['files'].items():
    media_suffixes = {'.pdf', '.jpg', '.jpeg', '.png', '.video'}
    if name.startswith('data/') and Path(name).suffix.lower() in media_suffixes:
        path = Path('/data') / name.removeprefix('data/')
        with path.open('rb') as source:
            assert hashlib.file_digest(source, 'sha256').hexdigest() == expected
"""
            self.compose(directory, "exec", "-T", "backend", "python", "-c", "pass")
            self.compose(
                directory,
                "run",
                "--rm",
                "--no-deps",
                "--user",
                "0:0",
                "-v",
                f"{self.bundle}:/backup:ro",
                "--entrypoint",
                "python",
                "backend",
                "-c",
                code,
            )

    def activate(self) -> None:
        temporary = self.root / "current.pending"
        temporary.unlink(missing_ok=True)
        temporary.symlink_to(self.target)
        temporary.replace(self.root / "current")

    def deploy(self) -> None:
        self.prepare()
        try:
            if self.previous:
                self.drain_backup()
            else:
                # A first deployment may only use empty, explicitly provisioned storage.
                self.compose(
                    self.target,
                    "run",
                    "--rm",
                    "--no-deps",
                    "--entrypoint",
                    "python",
                    "backend",
                    "-c",
                    "from pathlib import Path; "
                    "assert not any(Path('/data').iterdir()), 'Refusing existing data'",
                )
            self.started = True
            self.compose(self.target, "up", "-d", "--no-build", "--wait", "--wait-timeout", "180")
            self.maintenance(self.target, "begin")
            self.verify(self.target)
            self.activate()
            self.maintenance(self.target, "end")
        except (DeploymentError, OSError, ValueError):
            if self.previous:
                if self.started:
                    self.compose(self.target, "stop")
                    if self.schema(self.target) != self.before_schema:
                        raise DeploymentError(
                            "Schema changed: services stopped, maintenance retained. "
                            "Preserve live volume. "
                            "Use verified isolated recovery; automatic database restore forbidden."
                        ) from None
                self.compose(
                    self.previous,
                    "up",
                    "-d",
                    "--no-build",
                    "--wait",
                    "--wait-timeout",
                    "180",
                )
                self.verify(self.previous)
                self.maintenance(self.previous, "end")
                # Repair current if clearing maintenance failed after activation.
                temporary = self.root / "current.rollback"
                temporary.symlink_to(self.previous)
                temporary.replace(self.root / "current")
            elif self.started:
                self.compose(self.target, "stop")
            raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    os.umask(0o077)
    release = validate_release(json.loads(args.release.read_text()), args.revision)
    root = args.root.resolve(strict=True)
    with (root / "deployment.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="ytlecture-ghcr-") as docker_config:
            os.environ["DOCKER_CONFIG"] = docker_config
            run(
                [
                    "docker",
                    "login",
                    "ghcr.io",
                    "--username",
                    os.environ["GHCR_USER"],
                    "--password-stdin",
                ],
                data=os.environ["GHCR_TOKEN"],
            )
            try:
                Deployment(root, args.source.resolve(), release).deploy()
            except DeploymentError as error:
                parser.exit(1, f"Deployment failed: {error}\n")
            except (OSError, ValueError) as error:
                parser.exit(
                    1,
                    f"Deployment failed ({type(error).__name__}). "
                    "Inspect private deployment state; preserve all data.\n",
                )
    print(f"Deployment healthy: {args.revision}")


if __name__ == "__main__":
    main()
