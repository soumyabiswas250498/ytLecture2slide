#!/bin/bash
# Run as root after reviewing the pinned checkout. Registration token comes from stdin.
set -euo pipefail
umask 077
: "${RUNNER_REPOSITORY:?Set owner/repository}"
: "${RUNNER_VERSION:?Set official actions/runner release version without v}"
: "${RUNNER_SHA256:?Set official linux-x64 tarball SHA256}"
: "${DEPLOYMENT_ROOT:?Set dedicated persistent application root}"
RUNNER_ACCOUNT=${RUNNER_ACCOUNT:-ytlecture-runner}
RUNNER_DIRECTORY=${RUNNER_DIRECTORY:-/opt/ytlecture-runner}
POLICY_DIRECTORY=${POLICY_DIRECTORY:-/etc/ytlecture-runner}
test "$(id -u)" = 0
test "$(uname -m)" = x86_64
[[ "$RUNNER_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]
[[ "$RUNNER_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$RUNNER_SHA256" =~ ^[0-9a-f]{64}$ ]]
if id "$RUNNER_ACCOUNT" >/dev/null 2>&1 || test -e "$RUNNER_DIRECTORY"; then
  echo 'Refusing to overwrite an existing runner identity/directory' >&2
  exit 1
fi
# Docker group grants root-equivalent host access; do not reuse another service identity.
useradd --system --user-group --create-home --home-dir "$RUNNER_DIRECTORY" --shell /bin/bash "$RUNNER_ACCOUNT"
usermod -aG docker "$RUNNER_ACCOUNT"
install -d -m 700 -o "$RUNNER_ACCOUNT" -g "$RUNNER_ACCOUNT" "$DEPLOYMENT_ROOT"
install -d -m 755 "$POLICY_DIRECTORY"
install -m 755 "$(dirname "$0")/runner-guard.sh" "$POLICY_DIRECTORY/guard.sh"
ARCHIVE=$(mktemp)
trap 'rm -f "$ARCHIVE"' EXIT
curl --fail --location --proto '=https' --tlsv1.2 \
  "https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/actions-runner-linux-x64-$RUNNER_VERSION.tar.gz" -o "$ARCHIVE"
printf '%s  %s\n' "$RUNNER_SHA256" "$ARCHIVE" | sha256sum --check --status
tar -xzf "$ARCHIVE" -C "$RUNNER_DIRECTORY"
chown -R "$RUNNER_ACCOUNT:$RUNNER_ACCOUNT" "$RUNNER_DIRECTORY"
cd "$RUNNER_DIRECTORY"
# stdin must be non-echoing when the token is supplied through an interactive terminal.
read -r -s -p 'Short-lived GitHub runner registration token: ' REGISTRATION_TOKEN
printf '\n'
sudo -u "$RUNNER_ACCOUNT" ./config.sh --unattended --url "https://github.com/$RUNNER_REPOSITORY" \
  --token "$REGISTRATION_TOKEN" --name ytlecture2slide-homelab --labels ytlecture2slide-production \
  --work _work
unset REGISTRATION_TOKEN
./svc.sh install "$RUNNER_ACCOUNT"
SERVICE=$(cat .service)
install -d -m 755 "/etc/systemd/system/$SERVICE.d"
cat > "/etc/systemd/system/$SERVICE.d/production-policy.conf" <<EOF
[Service]
Environment=ACTIONS_RUNNER_HOOK_JOB_STARTED=$POLICY_DIRECTORY/guard.sh
Environment=YTLECTURE_REPOSITORY=$RUNNER_REPOSITORY
UMask=0077
EOF
systemctl daemon-reload
systemctl enable --now "$SERVICE"
systemctl is-active "$SERVICE"
