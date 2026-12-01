"""Host-side deployment regression tests; Docker and HTTP are never live dependencies."""

import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from homelab_deploy import Deployment, DeploymentError, validate_release

REVISION = "a" * 40
PAIR = {
    "revision": REVISION,
    "backend": "ghcr.io/test/lecture-backend@sha256:" + "b" * 64,
    "frontend": "ghcr.io/test/lecture-frontend@sha256:" + "c" * 64,
}


class ManifestTests(unittest.TestCase):
    def test_manifest_rejects_mixed_namespace_mutable_tags_and_wrong_revision(self) -> None:
        self.assertEqual(validate_release(PAIR, REVISION), PAIR)
        for patch_value in (
            {"backend": "ghcr.io/test/lecture-backend:latest"},
            {"frontend": "ghcr.io/other/lecture-frontend@sha256:" + "c" * 64},
            {"revision": "d" * 40},
        ):
            with self.assertRaises(DeploymentError):
                validate_release({**PAIR, **patch_value}, REVISION)

    def test_guard_rejects_pr_and_alternate_workflow_before_execution(self) -> None:
        trusted = {
            "YTLECTURE_REPOSITORY": "test/repo",
            "GITHUB_REPOSITORY": "test/repo",
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_REF": "refs/heads/production",
            "GITHUB_WORKFLOW_REF": (
                "test/repo/.github/workflows/production.yml@refs/heads/production"
            ),
            "GITHUB_JOB": "deploy",
        }
        guard = str(Path(__file__).with_name("runner-guard.sh"))
        self.assertEqual(
            subprocess.run(["bash", guard], env=trusted, capture_output=True).returncode, 0
        )
        for value in (
            {"GITHUB_EVENT_NAME": "pull_request"},
            {"GITHUB_REF": "refs/heads/main"},
            {"GITHUB_WORKFLOW_REF": "test/repo/.github/workflows/evil.yml@refs/heads/production"},
            {"GITHUB_JOB": "backend"},
        ):
            self.assertNotEqual(
                subprocess.run(
                    ["bash", guard], env={**trusted, **value}, capture_output=True
                ).returncode,
                0,
            )


class RecoveryTests(unittest.TestCase):
    def test_incompatible_schema_never_restarts_old_images_or_restores_database(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            previous = root / "releases" / ("d" * 40)
            previous.mkdir(parents=True)
            (root / "current").symlink_to(previous)
            deployment = Deployment(root, root, PAIR)
            actions: list[tuple[Path, tuple[str, ...]]] = []

            def compose(directory: Path, *args: str) -> str:
                actions.append((directory, args))
                if args[0] == "up":
                    raise DeploymentError("Synthetic unhealthy update")
                return ""

            def drained() -> None:
                deployment.before_schema = "original"
                deployment.drained = True

            with (
                patch.object(deployment, "prepare"),
                patch.object(deployment, "drain_backup", side_effect=drained),
                patch.object(deployment, "compose", side_effect=compose),
                patch.object(deployment, "schema", return_value="changed"),
                self.assertRaisesRegex(DeploymentError, "Schema changed"),
            ):
                deployment.deploy()
            self.assertEqual((root / "current").resolve(), previous)
            self.assertFalse(
                any(directory == previous and args[0] == "up" for directory, args in actions)
            )
            self.assertTrue(any(args == ("stop",) for _, args in actions))

    def test_compatible_rollback_verifies_health_before_resuming_queue(self) -> None:
        for healthy in (True, False):
            with self.subTest(rollback_healthy=healthy), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary).resolve()
                previous = root / "old"
                previous.mkdir()
                (root / "current").symlink_to(previous)
                deployment = Deployment(root, root, PAIR)

                def compose(directory: Path, *args: str, current: Deployment = deployment) -> str:
                    if directory == current.target and args[0] == "up":
                        raise DeploymentError("Candidate unhealthy")
                    return ""

                def drained(current: Deployment = deployment) -> None:
                    current.before_schema = "unchanged"
                    current.drained = True

                with (
                    patch.object(deployment, "prepare"),
                    patch.object(deployment, "drain_backup", side_effect=drained),
                    patch.object(deployment, "compose", side_effect=compose) as commands,
                    patch.object(deployment, "schema", return_value="unchanged"),
                    patch.object(deployment, "maintenance") as maintenance,
                    patch.object(
                        deployment,
                        "verify",
                        side_effect=None if healthy else DeploymentError("Rollback unhealthy"),
                    ) as verify,
                    self.assertRaisesRegex(
                        DeploymentError, "Candidate unhealthy" if healthy else "Rollback unhealthy"
                    ),
                ):
                    deployment.deploy()
                verify.assert_called_once_with(previous)
                self.assertTrue(
                    any(
                        call.args[0] == previous and call.args[1] == "up"
                        for call in commands.call_args_list
                    )
                )
                if healthy:
                    maintenance.assert_called_once_with(previous, "end")
                else:
                    maintenance.assert_not_called()
                self.assertEqual((root / "current").resolve(), previous)

    def test_drain_failure_does_not_start_candidate_images(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            previous = root / "old"
            previous.mkdir()
            (root / "current").symlink_to(previous)
            deployment = Deployment(root, root, PAIR)
            with (
                patch.object(deployment, "prepare"),
                patch.object(
                    deployment, "drain_backup", side_effect=DeploymentError("Drain timeout")
                ),
                patch.object(deployment, "compose", return_value="") as compose,
                patch.object(deployment, "maintenance"),
                patch.object(deployment, "verify"),
                self.assertRaises(DeploymentError),
            ):
                deployment.deploy()
            self.assertFalse(
                any(call.args[0] == deployment.target for call in compose.call_args_list)
            )


if __name__ == "__main__":
    unittest.main()
