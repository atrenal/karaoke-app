#!/usr/bin/env bash
# Update the running party server to another version, or roll it back, in one command.
# The party (room code, PIN, guests, queue, scores) stays on its volume throughout.
# For installs run with Docker Compose (scripts/install-ubuntu.sh or `docker compose up`).
#
#   ./scripts/update.sh                # newest published version (GHCR :latest)
#   ./scripts/update.sh abc1234        # the version built from that commit
#   ./scripts/update.sh v0.2.0         # a release tag
#   ./scripts/update.sh rollback       # back to the version that ran before (run again to undo)
#   ./scripts/update.sh status         # what's running, and what rollback would go back to
#   ./scripts/update.sh list           # recent versions you can pick, newest first
#   ./scripts/update.sh --build [ref]  # build that commit here instead of downloading it
#
# Every switch backs up the database first, waits for /healthz, and puts the old
# version back by itself if the new one doesn't come up.
set -euo pipefail

cd "$(dirname "$0")/.."
SERVICE=karaoke-party
LOCAL=karaoke-party # docker-compose.yml runs karaoke-party:latest
REMOTE="${KARAOKE_REMOTE_IMAGE:-ghcr.io/atrenal/karaoke-party}"
REPO="${REMOTE#*/}"
REGISTRY="${REMOTE%%/*}"

say() { printf '\n\033[1;35m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

pick_docker() {
  if docker info >/dev/null 2>&1; then DOCKER=(docker)
  elif sudo docker info >/dev/null 2>&1; then DOCKER=(sudo docker)
  else die "Docker isn't running. Install with ./scripts/install-ubuntu.sh first."
  fi
}
dk() { "${DOCKER[@]}" "$@"; }
image_id() { dk image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }
image_commit() {
  dk image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null |
    sed -n 's/^GIT_COMMIT=//p' | cut -c1-7 || true
}
# Whether two images are the same version. Building a commit again gives a new image ID, so
# the commit decides when it's known.
same_version() {
  local commit
  [ "$(image_id "$1")" != "$(image_id "$2")" ] || return 0
  commit="$(image_commit "$1")"
  [ -n "$commit" ] && [ "$commit" != unknown ] && [ "$commit" = "$(image_commit "$2")" ]
}
# The image the container runs (empty when there's no container), and whether it's up.
running_image() { dk inspect -f '{{.Image}}' "$SERVICE" 2>/dev/null || true; }
is_running() { [ "$(dk inspect -f '{{.State.Running}}' "$SERVICE" 2>/dev/null)" = true ]; }

# Keep the port the container uses now; without a container, .env or the default decides.
keep_port() {
  [ -z "${KARAOKE_PORT:-}" ] || return 0
  local port
  port="$(dk port "$SERVICE" 3000/tcp 2>/dev/null | head -1 | sed 's/.*://')" || true
  if [ -n "$port" ]; then export KARAOKE_PORT="$port"; fi
}

# Keep the phone address (PUBLIC_URL) the container has now, unless the shell or .env sets one.
keep_public_url() {
  [ -z "${PUBLIC_URL:-}" ] || return 0
  grep -qs '^PUBLIC_URL=.' .env && return 0
  local url
  url="$(dk inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$SERVICE" 2>/dev/null |
    sed -n 's/^PUBLIC_URL=//p')" || true
  if [ -n "$url" ]; then export PUBLIC_URL="$url"; fi
}

healthz() {
  dk compose exec -T "$SERVICE" wget -q -T 3 -O - http://127.0.0.1:3000/healthz 2>/dev/null
}

# Up to 90 s (KARAOKE_UPDATE_TIMEOUT) for /healthz from a container running image $1.
# Crash-looping fails early.
wait_healthy() {
  local want="$1" start=$SECONDS
  while [ $((SECONDS - start)) -lt "$UPDATE_TIMEOUT" ]; do
    sleep 2
    if [ "$(running_image)" = "$want" ] && healthz >/dev/null; then return 0; fi
    [ "$(dk inspect -f '{{.RestartCount}}' "$SERVICE" 2>/dev/null || echo 0)" -lt 3 ] || return 1
  done
  return 1
}

# A consistent copy of the database in the volume (/data/backups), last 10 kept.
# A server that isn't running is skipped; a backup that fails stops the update.
backup_db() {
  if ! is_running; then
    echo "  (No backup: the server isn't running.)"
    return 0
  fi
  # shellcheck disable=SC2016 # the $ and backticks are JavaScript
  dk compose exec -T "$SERVICE" node -e '
    const fs = require("node:fs"), { DatabaseSync } = require("node:sqlite");
    fs.mkdirSync("/data/backups", { recursive: true });
    const file = `/data/backups/karaoke-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
    new DatabaseSync(process.env.KARAOKE_DB).exec(`VACUUM INTO '"'"'${file}'"'"'`);
    console.log(`  Database backed up to ${file}`);
    const ours = fs.readdirSync("/data/backups").filter((f) => /^karaoke-.*\.db$/.test(f));
    for (const old of ours.sort().reverse().slice(10)) fs.rmSync(`/data/backups/${old}`);' ||
    die "Couldn't back up the database, so nothing was changed. (Disk full?)"
}

# Always a new container: Compose keeps the old one when only the image ID changed, and
# wait_healthy would wait for the new ID in vain.
start_latest() { dk compose up -d --no-build --pull never --force-recreate "$SERVICE" >/dev/null; }

swap_previous() {
  if ! { dk tag "$LOCAL:latest" "$LOCAL:swap" && dk tag "$LOCAL:previous" "$LOCAL:latest" &&
    dk tag "$LOCAL:swap" "$LOCAL:previous" && dk rmi "$LOCAL:swap" >/dev/null; }; then
    die "Docker couldn't retag the images."
  fi
}

# Run karaoke-party:latest and check it's the container answering. If not, swap
# previous back in, point previous at $1 ("keep" leaves it, empty removes it), and exit.
go_live() {
  local after_failure="$1"
  say "Restarting the server (phones reconnect by themselves)…"
  if start_latest && wait_healthy "$(image_id "$LOCAL:latest")"; then
    say "Running: $(healthz)"
    return 0
  fi
  dk compose logs --tail 30 "$SERVICE" || true
  [ -n "$(image_id "$LOCAL:previous")" ] ||
    die "That version didn't start, and there's no older one to go back to. Its log is above."
  say "That version didn't start. Putting the old one back…"
  swap_previous
  case "$after_failure" in
    keep) ;;
    "") dk rmi "$LOCAL:previous" >/dev/null || true ;;
    *) dk tag "$after_failure" "$LOCAL:previous" || true ;;
  esac
  start_latest || true # a compose error may have left the old container running
  if wait_healthy "$(image_id "$LOCAL:latest")"; then
    die "That version didn't start, so the old one is back: $(healthz). Its log is above."
  fi
  die "That version didn't start, and the old one isn't answering either. See: docker compose logs $SERVICE"
}

# Make $1 the running version, keeping the current one as karaoke-party:previous.
switch_to() {
  local new="$1" id before running
  id="$(image_id "$new")"
  running="$(running_image)"
  if [ -n "$running" ] && same_version "$running" "$new" && healthz >/dev/null; then
    say "Already running that version ($(image_commit "$new"))."
    return 0
  fi
  backup_db
  before="$(image_id "$LOCAL:previous")"
  # Retrying an interrupted switch: latest is already the target, so previous stays.
  if [ "$(image_id "$LOCAL:latest")" != "$id" ]; then
    # The same version built again isn't something to roll back to.
    if [ -n "$(image_id "$LOCAL:latest")" ] && ! same_version "$LOCAL:latest" "$new"; then
      dk tag "$LOCAL:latest" "$LOCAL:previous" || die "Docker couldn't tag the current version."
    fi
    dk tag "$new" "$LOCAL:latest" || die "Docker couldn't tag $new."
  fi
  go_live "$before"
  prune_images
  echo "  Undo with: ./scripts/update.sh rollback"
}

# Untag downloaded or built versions that are neither running nor the rollback target.
prune_images() {
  local keep ref
  keep=" $(image_id "$LOCAL:latest") $(image_id "$LOCAL:previous") "
  dk image ls --format '{{.Repository}}:{{.Tag}}' |
    { grep -E "^$REMOTE:|^$LOCAL:sha-" || true; } |
    while read -r ref; do
      [[ "$keep" == *" $(image_id "$ref") "* ]] || dk rmi "$ref" >/dev/null 2>&1 || true
    done
}

# latest → :latest, v1.2.3 → :1.2.3, a commit → :sha-abc1234, anything else as is.
remote_tag() {
  local ref="${1,,}"
  if [[ "$ref" =~ ^v([0-9].*)$ ]]; then echo "${BASH_REMATCH[1]}"
  elif [[ "$ref" =~ ^[0-9a-f]{7,40}$ ]]; then echo "sha-${ref:0:7}"
  elif [[ "$ref" =~ ^[0-9a-f]{1,6}$ ]]; then die "Give at least 7 characters of the commit."
  else echo "$ref"
  fi
}

cmd_pull() {
  local ref="$1" image
  image="$REMOTE:$(remote_tag "$ref")"
  if [ "$ref" = latest ]; then refresh_checkout; fi
  say "Downloading $image (only the layers that changed)…"
  dk pull "$image" || die "Couldn't download $image. Check the version with
  ./scripts/update.sh list, or build it here instead: ./scripts/update.sh --build $ref"
  switch_to "$image"
}

cmd_build() {
  command -v git >/dev/null || die "--build needs git."
  git fetch -q origin || echo "  (Couldn't reach GitHub; building from commits already here.)"
  local ref="${1:-origin/main}" sha
  sha="$(git rev-parse --verify -q "$ref^{commit}")" || die "No commit called '$ref'."
  say "Building ${sha:0:7} here (a few minutes the first time, faster after)…"
  git archive "$sha" | dk build --build-arg "GIT_COMMIT=$sha" -t "$LOCAL:sha-${sha:0:7}" - ||
    die "The build failed; nothing was changed."
  switch_to "$LOCAL:sha-${sha:0:7}"
}

# Before moving to the newest version, bring this checkout (scripts, docker-compose.yml)
# up to date, so the restart already uses the new compose file.
refresh_checkout() {
  [ -d .git ] || return 0
  if [ "$(git rev-parse --abbrev-ref HEAD)" != main ] || ! git diff --quiet HEAD; then
    echo "  (This checkout isn't a clean main, so its scripts weren't updated.)"
  elif ! git pull -q --ff-only origin main; then
    echo "  (Couldn't fast-forward main, so its scripts weren't updated.)"
  fi
}

cmd_rollback() {
  [ -n "$(image_id "$LOCAL:previous")" ] || die "Nothing to roll back to yet."
  say "Rolling back to $(image_commit "$LOCAL:previous")…"
  backup_db
  swap_previous
  go_live keep
  echo "  Undo with: ./scripts/update.sh rollback"
}

cmd_status() {
  local image
  image="$(running_image)"
  if [ -z "$image" ]; then echo "Running:  nothing (no container)"
  elif healthz >/dev/null; then echo "Running:  $(healthz)"
  else echo "Running:  commit $(image_commit "$image"), but it isn't answering"
  fi
  if [ -n "$(image_id "$LOCAL:previous")" ]; then
    echo "Rollback: commit $(image_commit "$LOCAL:previous") (./scripts/update.sh rollback)"
  else
    echo "Rollback: nothing yet (the first update keeps the current version for it)"
  fi
}

# Every tag published on the registry, one per line (1000 per page).
published_tags() {
  local token last="" page
  token="$(curl -fsS "https://$REGISTRY/token?scope=repository:$REPO:pull" 2>/dev/null |
    sed -n 's/.*"token":"\([^"]*\)".*/\1/p')" || return 0
  while page="$(curl -fsS -H "Authorization: Bearer $token" \
    "https://$REGISTRY/v2/$REPO/tags/list?n=1000${last:+&last=$last}" 2>/dev/null |
    tr ',' '\n' | tr -d '"[]{}' | { grep -v '^name:' || true; } | sed 's/^tags://')" &&
    [ -n "$page" ]; do
    echo "$page"
    [ "$(wc -l <<<"$page")" -ge 1000 ] || break
    last="$(tail -1 <<<"$page")"
  done
}

cmd_list() {
  local running tags releases
  running="$(image_commit "$(running_image)")"
  tags="$(published_tags || true)"
  git fetch -q origin 2>/dev/null || true
  echo "Recent versions on main, newest first (* running, d = ready to download):"
  git log -15 --first-parent --format='%h %ad %s' --date=short origin/main |
    while read -r sha rest; do
      local mark=" " dl=" "
      if [ -n "$running" ] && [ "${sha:0:7}" = "$running" ]; then mark="*"; fi
      if grep -qx "sha-${sha:0:7}" <<<"$tags"; then dl="d"; fi
      echo "$mark $dl ${sha:0:7}  $rest"
    done
  releases="$({ grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' <<<"$tags" || true; } | sort -V | tail -5 | tr '\n' ' ')"
  if [ -n "$releases" ]; then echo "Releases: $releases"; fi
  echo "Pick one: ./scripts/update.sh <commit>, or --build <commit> for one without d."
}

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; }

main() {
  case "${1:-}" in
    -h | --help | help) usage; return 0 ;;
    --build) [ $# -le 2 ] || die "Too many arguments. See ./scripts/update.sh --help" ;;
    -*) die "Unknown option $1. See ./scripts/update.sh --help" ;;
    *) [ $# -le 1 ] || die "Too many arguments. See ./scripts/update.sh --help" ;;
  esac
  UPDATE_TIMEOUT="${KARAOKE_UPDATE_TIMEOUT:-90}"
  [[ "$UPDATE_TIMEOUT" =~ ^[1-9][0-9]{0,3}$ ]] ||
    die "KARAOKE_UPDATE_TIMEOUT must be whole seconds from 1 to 9999, not '$UPDATE_TIMEOUT'."
  pick_docker
  keep_port
  keep_public_url
  # One update or install at a time (install-ubuntu.sh takes the same lock).
  exec 9>.update.lock
  flock -n 9 || die "Another update or install is running."
  case "${1:-latest}" in
    status) cmd_status ;;
    list) cmd_list ;;
    rollback) cmd_rollback ;;
    --build) cmd_build "${2:-}" ;;
    *) cmd_pull "${1:-latest}" ;;
  esac
}

# Everything runs from main, so a `git pull` that rewrites this file mid-run is harmless.
main "$@"
exit
