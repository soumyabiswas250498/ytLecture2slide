#!/bin/bash
# Root-owned pre-job hook. Labels alone do not restrict who can schedule a runner.
set -eu
: "${YTLECTURE_REPOSITORY:?Set trusted owner/repository in the systemd service}"
test "${GITHUB_REPOSITORY:-}" = "$YTLECTURE_REPOSITORY"
test "${GITHUB_EVENT_NAME:-}" = push
test "${GITHUB_REF:-}" = refs/heads/production
test "${GITHUB_WORKFLOW_REF:-}" = "$YTLECTURE_REPOSITORY/.github/workflows/production.yml@refs/heads/production"
test "${GITHUB_JOB:-}" = deploy
printf '%s\n' 'Trusted production deployment accepted'
