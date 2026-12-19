#!/usr/bin/env bash
# One command for the Docker install: start, stop, restart, update, status, logs.
# The party (room code, PIN, guests, queue, scores) stays on its Docker volume.
#
#   ./karaoke.sh start             # start the server (installs and builds the first time)
#   ./karaoke.sh stop              # stop it
#   ./karaoke.sh restart           # restart it (phones reconnect by themselves; a changed
#                                  # Wi-Fi address is saved in .env as PUBLIC_URL)
#   ./karaoke.sh update            # git pull, rebuild here, self-test, restart
#   ./karaoke.sh update --image    # download the newest published image instead
#   ./karaoke.sh rollback          # back to the version that ran before (again to undo)
#   ./karaoke.sh status            # running or not, version, links
#   ./karaoke.sh logs              # follow the server log (Ctrl+C to leave)
#   ./karaoke.sh links             # the phone, TV and host links, with a QR code
#
# It wraps scripts/install-ubuntu.sh (build and start) and scripts/update.sh
# (published images and rollback); see DOCKER.md for those.
set -euo pipefail

cd "$(dirname "$0")"
SERVICE=karaoke-party

say() { printf '\n\033[1;35m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '4,14p' "$0" | sed 's/^# \{0,1\}//'
}

# `docker` as you, or through sudo until you're in the docker group.
pick_docker() {
  command -v docker >/dev/null 2>&1 ||
    die "Docker isn't installed. Run: ./karaoke.sh start (on Ubuntu it installs Docker)"
  if docker info >/dev/null 2>&1; then
    DOCKER=(docker)
  elif sudo docker info >/dev/null 2>&1; then
    DOCKER=(sudo docker)
  else
    die "Docker is installed but not running. Try: sudo systemctl start docker"
  fi
}
dk() { "${DOCKER[@]}" "$@"; }

has_container() { dk inspect "$SERVICE" >/dev/null 2>&1; }
has_image() { dk image inspect karaoke-party:latest >/dev/null 2>&1; }
is_running() { [ "$(dk inspect -f '{{.State.Running}}' "$SERVICE" 2>/dev/null)" = true ]; }

healthz() {
  dk compose exec -T "$SERVICE" wget -q -T 3 -O - http://127.0.0.1:3000/healthz 2>/dev/null
}

wait_healthy() {
  say "Waiting for the server to answer…"
  for _ in $(seq 1 60); do
    if healthz >/dev/null; then return 0; fi
    sleep 2
  done
  dk compose logs --tail 40 "$SERVICE" || true
  die "The server didn't answer in 2 minutes. The log is above."
}

# The values the running container was started with.
container_env() {
  dk inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$SERVICE" 2>/dev/null |
    sed -n "s/^$1=//p" || true
}
host_port() {
  dk port "$SERVICE" 3000/tcp 2>/dev/null | head -1 | sed 's/.*://' || true
}
# Keep the port the container was set up with (running or stopped), so the TV's
# QR code stays right; KARAOKE_PORT in the shell wins.
keep_port() {
  [ -z "${KARAOKE_PORT:-}" ] || return 0
  local port
  port="$(dk inspect -f '{{with index .HostConfig.PortBindings "3000/tcp"}}{{(index . 0).HostPort}}{{end}}' \
    "$SERVICE" 2>/dev/null || true)"
  if [ -n "$port" ]; then export KARAOKE_PORT="$port"; fi
}
room_code() {
  dk compose logs "$SERVICE" 2>/dev/null |
    grep -o 'room code [A-Z]\{4\}' | tail -1 | awk '{print $3}' || true
}

# The saved PUBLIC_URL goes stale when this computer's Wi-Fi address changes, and
# then the links and TV QR code point nowhere. If .env holds an old private LAN
# address (http://192.168.x.x:PORT and the like), point it at the current one.
# A PUBLIC_URL set in the shell, or a hostname or public address in .env, is the
# host's choice and stays. Returns 0 when it changed .env.
refresh_public_url() {
  [ -z "${PUBLIC_URL:-}" ] && [ -f .env ] || return 1
  # shellcheck source=scripts/lib/public-url.sh
  . scripts/lib/public-url.sh
  local saved host port ip
  saved="$(env_file_value .env PUBLIC_URL)"
  [[ "$saved" =~ ^http://(10\.[0-9.]+|192\.168\.[0-9.]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9.]+):([0-9]+)/?$ ]] ||
    return 1
  host="${BASH_REMATCH[1]}"
  port="${BASH_REMATCH[3]}"
  ip="$(lan_address)"
  { [ "$ip" != localhost ] && [ "$ip" != "$host" ]; } || return 1
  sed -i -E "s|^([[:space:]]*(export[[:space:]]+)?PUBLIC_URL[[:space:]]*=).*|\\1http://$ip:$port|" .env ||
    die "Couldn't update PUBLIC_URL in .env. Set it to http://$ip:$port yourself."
  say "This computer's address changed ($host → $ip): PUBLIC_URL in .env now says http://$ip:$port"
}

print_links() {
  local base code
  base="$(container_env PUBLIC_URL)"
  if [ -z "$base" ]; then
    # shellcheck source=scripts/lib/public-url.sh
    . scripts/lib/public-url.sh
    base="http://$(lan_address):$(host_port)"
  fi
  code="$(container_env ROOM_CODE)"
  [ -n "$code" ] || code="$(room_code)"
  dk compose exec -T "$SERVICE" node -e \
    'require("qrcode").toString(process.argv[1], { type: "terminal", small: true }).then(console.log)' \
    "$base/${code:+?room=$code}" 2>/dev/null || true
  cat <<EOF
  Phone:  $base/${code:+?room=$code}
  TV:     $base/tv${code:+?room=$code}
  Host:   $base/admin${code:+?room=$code}
  Room:   ${code:-shown on the TV}
EOF
}

cmd_start() {
  if ! command -v docker >/dev/null 2>&1; then
    say "First start: installing and building (this takes a few minutes)…"
    exec ./scripts/install-ubuntu.sh
  fi
  pick_docker
  if ! has_image; then
    say "First start: building and starting (this takes a few minutes)…"
    exec ./scripts/install-ubuntu.sh
  fi
  if refresh_public_url && is_running; then
    say "Applying the new address…"
    keep_port
    dk compose up -d --no-build "$SERVICE"
  elif is_running; then
    say "Already running."
  else
    say "Starting the party server…"
    keep_port
    dk compose up -d --no-build "$SERVICE"
  fi
  wait_healthy
  say "Ready!"
  print_links
}

cmd_stop() {
  pick_docker
  if ! is_running; then
    say "The party server isn't running."
    return 0
  fi
  say "Stopping the party server (the party is kept)…"
  dk compose stop "$SERVICE"
  say "Stopped. Start it again with: ./karaoke.sh start"
}

cmd_restart() {
  pick_docker
  has_container || die "There's no party server yet. Run: ./karaoke.sh start"
  if refresh_public_url; then
    # restart keeps the old environment; up recreates the container with the new one.
    say "Restarting the party server with the new address…"
    keep_port
    dk compose up -d --no-build "$SERVICE"
  else
    say "Restarting the party server (phones reconnect by themselves)…"
    dk compose restart "$SERVICE"
  fi
  wait_healthy
  say "Running: $(healthz)"
}

# Pull the newest code, then build, self-test and restart with install-ubuntu.sh.
update_from_git() {
  command -v git >/dev/null 2>&1 || die "git isn't installed. Try: ./karaoke.sh update --image"
  git rev-parse --git-dir >/dev/null 2>&1 ||
    die "This folder isn't a git clone. Try: ./karaoke.sh update --image"
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    git status --short --untracked-files=no
    die "You have local changes (above). Commit or stash them, then update again."
  fi
  local before
  before="$(git rev-parse --short HEAD)"
  say "Getting the newest code…"
  git pull --ff-only || die "git couldn't fast-forward. Check: git status"
  local after
  after="$(git rev-parse --short HEAD)"
  if [ "$before" = "$after" ]; then
    echo "  Already up to date ($after). Rebuilding anyway."
  else
    echo "  $before → $after"
    git log --oneline "$before..$after" | head -15 | sed 's/^/    /'
  fi
  if command -v docker >/dev/null 2>&1; then
    pick_docker
    keep_port
  fi
  exec ./scripts/install-ubuntu.sh
}

cmd_update() {
  case "${1:-}" in
    "") update_from_git ;;
    --image) shift; exec ./scripts/update.sh "$@" ;;
    *) die "Unknown option: $1 (try: ./karaoke.sh update, or ./karaoke.sh update --image)" ;;
  esac
}

cmd_status() {
  pick_docker
  if ! has_container; then
    say "Not installed yet. Run: ./karaoke.sh start"
    return 0
  fi
  if ! is_running; then
    say "Stopped. Start it with: ./karaoke.sh start"
    return 0
  fi
  local health
  if health="$(healthz)"; then
    say "Running: $health"
  else
    say "The container is up but the server isn't answering yet. See: ./karaoke.sh logs"
  fi
  print_links
  if [ -x scripts/update.sh ]; then
    ./scripts/update.sh status 2>/dev/null | sed -n '/[Rr]ollback/p' || true
  fi
}

cmd_logs() {
  pick_docker
  dk compose logs -f --tail "${1:-100}" "$SERVICE"
}

cmd_links() {
  pick_docker
  is_running || die "The party server isn't running. Start it with: ./karaoke.sh start"
  print_links
}

main() {
  local cmd="${1:-}"
  [ $# -eq 0 ] || shift
  case "$cmd" in
    start | up) cmd_start ;;
    stop | down) cmd_stop ;;
    restart) cmd_restart ;;
    update | upgrade) cmd_update "$@" ;;
    rollback) pick_docker; exec ./scripts/update.sh rollback ;;
    status) cmd_status ;;
    logs | log) cmd_logs "$@" ;;
    links | qr) cmd_links ;;
    "" | help | -h | --help) usage ;;
    *) usage; die "Unknown command: $cmd" ;;
  esac
}

main "$@"
