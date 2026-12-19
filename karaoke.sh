#!/usr/bin/env bash
# One command for the Docker install: start, stop, restart, update, status, logs.
# The party (room code, PIN, guests, queue, scores) stays on its Docker volume.
#
#   ./karaoke.sh start             # start the server (installs and builds the first time)
#   ./karaoke.sh stop              # stop it
#   ./karaoke.sh restart           # restart it and reload .env (phones reconnect by themselves)
#   ./karaoke.sh update            # on main: git pull, rebuild here, self-test, restart
#   ./karaoke.sh update --image    # download the newest published image instead
#   ./karaoke.sh rollback          # back to the version that ran before (again to undo)
#   ./karaoke.sh status            # running or not, version, links
#   ./karaoke.sh logs [lines]      # follow the server log (Ctrl+C to leave)
#   ./karaoke.sh links             # the phone, TV and host links, with a QR code
#
# Linux with Docker Engine and Compose v2. The first start installs Docker only on
# Ubuntu or Debian (apt, through scripts/install-ubuntu.sh); on other distributions
# install Docker and its Compose plugin first. macOS isn't supported yet. It wraps
# scripts/install-ubuntu.sh and scripts/update.sh; see DOCKER.md.
set -euo pipefail

cd "$(dirname "$0")"
SERVICE=karaoke-party

# Colours only on a terminal, so logs and pipes get plain text.
say() { if [ -t 1 ]; then printf '\n\033[1;35m==>\033[0m %s\n' "$*"; else printf '\n==> %s\n' "$*"; fi; }
die() {
  if [ -t 2 ]; then printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; else printf '\nError: %s\n' "$*" >&2; fi
  exit 1
}

# shellcheck source=scripts/lib/public-url.sh
. scripts/lib/public-url.sh

usage() {
  awk 'NR >= 5 && /^#$/ { exit } NR >= 5 { sub(/^# ?/, ""); print }' "$0"
}

# `docker` as you, or through sudo until you're in the docker group; Compose v2 required.
pick_docker() {
  command -v docker >/dev/null 2>&1 ||
    die "Docker isn't installed. On Ubuntu, ./karaoke.sh start installs it; elsewhere install Docker Engine and its Compose plugin."
  local err
  if err="$(docker info 2>&1 >/dev/null)"; then
    DOCKER=(docker)
  elif [[ "$err" == *"ermission denied"* ]]; then
    sudo docker info >/dev/null 2>&1 ||
      die "You can't use Docker, even with sudo. Docker said: $err"
    DOCKER=(sudo docker)
    echo "Using sudo for Docker. To drop it: sudo usermod -aG docker \$USER, then log in again."
  elif [[ "$err" == *"annot connect"* || "$err" == *"daemon running"* ]]; then
    die "Docker is installed but not running. Try: sudo systemctl start docker"
  else
    die "Docker isn't answering. It said: $err"
  fi
  dk compose version >/dev/null 2>&1 ||
    die "Docker Compose v2 (\"docker compose\") is missing; the old docker-compose v1 isn't supported. On Ubuntu: sudo apt-get install -y docker-compose-v2"
}
dk() { "${DOCKER[@]}" "$@"; }

# Installed means the Compose container exists (running or stopped).
installed() { dk inspect "$SERVICE" >/dev/null 2>&1; }
is_running() { [ "$(dk inspect -f '{{.State.Running}}' "$SERVICE" 2>/dev/null)" = true ]; }
restart_count() { dk inspect -f '{{.RestartCount}}' "$SERVICE" 2>/dev/null || echo 0; }

healthz() {
  dk compose exec -T "$SERVICE" wget -q -T 3 -O - http://127.0.0.1:3000/healthz 2>/dev/null
}

# Up to 2 minutes for /healthz; gives up early when the container stops or crash-loops.
wait_healthy() {
  say "Waiting for the server to answer…"
  local restarts start=$SECONDS
  restarts="$(restart_count)"
  while [ $((SECONDS - start)) -lt "${KARAOKE_WAIT_SECONDS:-120}" ]; do
    if healthz >/dev/null; then return 0; fi
    if ! is_running || [ "$(restart_count)" -ge $((restarts + 3)) ]; then
      dk compose logs --tail 40 "$SERVICE" || true
      die "The server stopped instead of starting. The log is above."
    fi
    sleep 2
  done
  dk compose logs --tail 40 "$SERVICE" || true
  die "The server didn't answer in time. The log is above."
}

# The values the container was started with.
container_env() {
  dk inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$SERVICE" 2>/dev/null |
    sed -n "s/^$1=//p" || true
}
# The host port: KARAOKE_PORT in the shell, else the one the container was set up with
# (running or stopped), else KARAOKE_PORT in .env. Exported so install-ubuntu.sh and
# Compose keep it, and the TV's QR code stays right.
keep_port() {
  [ -z "${KARAOKE_PORT:-}" ] || return 0
  local port
  port="$(dk inspect -f '{{with index .HostConfig.PortBindings "3000/tcp"}}{{(index . 0).HostPort}}{{end}}' \
    "$SERVICE" 2>/dev/null || true)"
  [ -n "$port" ] || port="$(env_file_value .env KARAOKE_PORT)"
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
  [ -n "$base" ] || base="http://$(lan_address):$(dk port "$SERVICE" 3000/tcp 2>/dev/null | head -1 | sed 's/.*://')"
  base="${base%/}"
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

# Install Docker (Ubuntu or Debian) and build and start the server.
first_install() {
  say "First start: installing and building (this takes a few minutes)…"
  exec ./scripts/install-ubuntu.sh
}

# Create (or recreate) the container from .env and the local image, keeping the port.
compose_up() {
  keep_port
  dk compose up -d --no-build --pull never "$@" "$SERVICE"
}

cmd_start() {
  if ! command -v docker >/dev/null 2>&1; then
    command -v apt-get >/dev/null 2>&1 ||
      die "Docker isn't installed, and only Ubuntu or Debian can have it installed for you. Install Docker Engine and its Compose plugin, then run ./karaoke.sh start again."
    first_install
  fi
  pick_docker
  if ! installed; then
    keep_port
    first_install
  fi
  if refresh_public_url && is_running; then
    say "Applying the new address…"
    compose_up
  elif is_running; then
    say "Already running."
  else
    say "Starting the party server…"
    compose_up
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

# Recreating, unlike `docker compose restart`, picks up changes to .env.
cmd_restart() {
  pick_docker
  installed || die "There's no party server yet. Run: ./karaoke.sh start"
  refresh_public_url || true
  say "Restarting the party server (phones reconnect by themselves)…"
  compose_up --force-recreate
  wait_healthy
  say "Running: $(healthz)"
}

# Pull the newest main, then build, self-test and restart with install-ubuntu.sh.
update_from_git() {
  command -v git >/dev/null 2>&1 || die "git isn't installed. Try: ./karaoke.sh update --image"
  git rev-parse --git-dir >/dev/null 2>&1 ||
    die "This folder isn't a git clone. Try: ./karaoke.sh update --image"
  local branch before after
  branch="$(git symbolic-ref --short -q HEAD || true)"
  if [ "$branch" != main ] && [ "${KARAOKE_UPDATE_ANY_BRANCH:-}" != yes ]; then
    die "This clone is on ${branch:-a detached commit}, not main. Switch with: git switch main
  (or update this branch anyway: KARAOKE_UPDATE_ANY_BRANCH=yes ./karaoke.sh update)"
  fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    git status --short --untracked-files=no
    die "You have local changes (above). Commit or stash them, then update again."
  fi
  before="$(git rev-parse --short HEAD)"
  say "Getting the newest code…"
  git pull --ff-only || die "git couldn't fast-forward. Check: git status"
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
  if ! installed; then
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
  ./scripts/update.sh status 2>/dev/null | grep '^Rollback:' || true
}

cmd_logs() {
  [[ "${1:-100}" =~ ^[0-9]+$ ]] || die "logs takes a number of lines, like: ./karaoke.sh logs 200"
  pick_docker
  dk compose logs -f --tail "${1:-100}" "$SERVICE"
}

cmd_links() {
  pick_docker
  is_running || die "The party server isn't running. Start it with: ./karaoke.sh start"
  print_links
}

# Commands other than update and logs take no arguments.
no_args() { [ "$#" -eq 0 ] || { usage; die "Unexpected argument: $1"; }; }

main() {
  local cmd="${1:-}" arg
  [ $# -eq 0 ] || shift
  for arg in "$@"; do
    case "$arg" in -h | --help) usage; return 0 ;; esac
  done
  case "$cmd" in
    start | up) no_args "$@"; cmd_start ;;
    stop | down) no_args "$@"; cmd_stop ;;
    restart) no_args "$@"; cmd_restart ;;
    update | upgrade) cmd_update "$@" ;;
    rollback) no_args "$@"; pick_docker; exec ./scripts/update.sh rollback ;;
    status) no_args "$@"; cmd_status ;;
    logs | log) [ $# -le 1 ] || no_args "$@"; cmd_logs "$@" ;;
    links | qr) no_args "$@"; cmd_links ;;
    "" | help | -h | --help) usage ;;
    *) usage; die "Unknown command: $cmd" ;;
  esac
}

main "$@"
