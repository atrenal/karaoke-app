#!/usr/bin/env bash
# One-command install for Ubuntu: installs Docker if it's missing, builds and starts
# the party server with Docker Compose, waits until it's healthy, runs the self-test,
# then prints the links and a QR code your phone can scan to join.
#
#   ./scripts/install-ubuntu.sh            # install or update, then start
#   KARAOKE_PORT=8080 ./scripts/install-ubuntu.sh
#
# Safe to run again: the party (room code, PIN, guests, queue) stays on its volume.
set -euo pipefail

cd "$(dirname "$0")/.."
PORT="${KARAOKE_PORT:-3967}"
SERVICE=karaoke-party
export KARAOKE_PORT="$PORT"
# The commit shown in /healthz and the host screen (stays "unknown" outside git).
GIT_COMMIT="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
export GIT_COMMIT

say() { printf '\n\033[1;35m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

install_docker() {
  say "Docker isn't installed. Installing it from Ubuntu's packages (asks for your password)…"
  sudo apt-get update
  sudo apt-get install -y docker.io docker-compose-v2
  sudo systemctl enable --now docker
}

# `docker` as you, or through sudo until you're in the docker group.
pick_docker() {
  if docker info >/dev/null 2>&1; then
    DOCKER=(docker)
  elif sudo docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
    echo "Using sudo for Docker. To drop it: sudo usermod -aG docker \$USER, then log in again."
  else
    die "Docker is installed but not running. Try: sudo systemctl start docker"
  fi
  "${DOCKER[@]}" compose version >/dev/null 2>&1 ||
    die "Docker Compose is missing. Install it with: sudo apt-get install -y docker-compose-v2"
}

wait_healthy() {
  say "Waiting for the server to answer…"
  for _ in $(seq 1 90); do
    if "${DOCKER[@]}" compose exec -T "$SERVICE" \
      wget -q -O /dev/null http://127.0.0.1:3000/healthz 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  "${DOCKER[@]}" compose logs --tail 40 "$SERVICE"
  die "The server didn't come up in 3 minutes. The log is above."
}

# The address phones reach this computer on: the one its default route leaves from,
# else the first that isn't a Docker bridge (hostname -I can list docker0 first).
lan_address() {
  local ip
  ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
  [ -n "$ip" ] || ip="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -v -e '^172\.1[7-9]\.' -e '^$' | head -1)"
  echo "${ip:-localhost}"
}

# The TV's QR code shows PUBLIC_URL: the container only knows its own Docker address.
# Set in the shell or .env, it wins; otherwise it's this computer's Wi-Fi address.
pick_public_url() {
  [ -z "${PUBLIC_URL:-}" ] || return 0
  grep -qs '^PUBLIC_URL=.' .env && return 0
  [ "$IP" = localhost ] && return 0
  export PUBLIC_URL="http://$IP:$PORT"
}

room_code() {
  "${DOCKER[@]}" compose logs "$SERVICE" 2>/dev/null |
    grep -o 'room code [A-Z]\{4\}' | tail -1 | awk '{print $3}'
}

print_qr() {
  "${DOCKER[@]}" compose exec -T "$SERVICE" node -e \
    'require("qrcode").toString(process.argv[1], { type: "terminal", small: true }).then(console.log)' \
    "$1" || true
}

# The commit an image was built from (empty when there's no image).
image_commit() {
  "${DOCKER[@]}" image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null |
    sed -n 's/^GIT_COMMIT=//p' || true
}

command -v docker >/dev/null 2>&1 || install_docker
pick_docker

# One install or update at a time (scripts/update.sh takes the same lock).
exec 9>.update.lock
flock -n 9 || die "Another install or update is running."

IP="$(lan_address)"
pick_public_url

say "Building and starting the party server on port $PORT…"
OLD_IMAGE="$("${DOCKER[@]}" image inspect -f '{{.Id}}' karaoke-party:latest 2>/dev/null || true)"
OLD_COMMIT="$(image_commit karaoke-party:latest)"
"${DOCKER[@]}" compose build
# Keep the version this replaced, for ./scripts/update.sh rollback (after a good build only).
# Building the same commit again replaces nothing, so the rollback version stays.
NEW_IMAGE="$("${DOCKER[@]}" image inspect -f '{{.Id}}' karaoke-party:latest)"
if [ -n "$OLD_IMAGE" ] && [ "$OLD_IMAGE" != "$NEW_IMAGE" ] &&
  { [ "$GIT_COMMIT" = unknown ] || [ "$OLD_COMMIT" != "$GIT_COMMIT" ]; }; then
  "${DOCKER[@]}" tag "$OLD_IMAGE" karaoke-party:previous
fi
"${DOCKER[@]}" compose up -d --no-build --remove-orphans
wait_healthy

say "Running the self-test (a throwaway copy; your party isn't touched)…"
"${DOCKER[@]}" run --rm karaoke-party node scripts/self-test.mjs ||
  die "The self-test failed. Its output is above."

CODE="$(room_code)"
PHONE_URL="http://$IP:$PORT/${CODE:+?room=$CODE}"
TV_URL="http://$IP:$PORT/tv${CODE:+?room=$CODE}"
ADMIN_URL="http://$IP:$PORT/admin${CODE:+?room=$CODE}"

say "Ready! Scan this with your phone to join (same Wi-Fi):"
print_qr "$PHONE_URL"
cat <<EOF
  Phone:  $PHONE_URL
  TV:     $TV_URL   (open on the TV or a laptop, full screen)
  Host:   $ADMIN_URL   (pause, skip, volume; you pick the host PIN)
  Room:   ${CODE:-shown on the TV}

  First song: on your phone, tap "Try the demo song". It plays 40 seconds of
  music with lyrics on the TV. If the TV shows "Tap to turn on the music", tap it.
EOF

if command -v ufw >/dev/null 2>&1 && sudo -n ufw status 2>/dev/null | grep -q "Status: active"; then
  echo
  echo "  The firewall is on. If phones can't connect: sudo ufw allow $PORT/tcp"
fi
