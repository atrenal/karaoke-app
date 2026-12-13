#!/usr/bin/env bash
# Update the running party server to another version, or roll it back, in one command.
# The party (room code, PIN, guests, queue, scores) stays on its volume throughout.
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
REPO="${REMOTE#ghcr.io/}"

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
    sed -n 's/^GIT_COMMIT=//p' | cut -c1-7
}

# Keep the port the server runs on now, even if it was only set in the shell at install.
keep_port() {
  if [ -z "${KARAOKE_PORT:-}" ]; then
    KARAOKE_PORT="$(dk port "$SERVICE" 3000/tcp 2>/dev/null | head -1 | sed 's/.*://')"
  fi
  export KARAOKE_PORT="${KARAOKE_PORT:-3967}"
}

healthz() {
  dk compose exec -T "$SERVICE" wget -q -O - http://127.0.0.1:3000/healthz 2>/dev/null
}

# Up to 90 s for /healthz; a crash (the container restarting) fails at once.
wait_healthy() {
  for _ in $(seq 1 45); do
    sleep 2
    if healthz >/dev/null; then return 0; fi
    [ "$(dk inspect -f '{{.RestartCount}}' "$SERVICE" 2>/dev/null)" = 0 ] || return 1
  done
  return 1
}

# A consistent copy of the database inside the volume (/data/backups), last 10 kept.
backup_db() {
  # shellcheck disable=SC2016 # the $ and backticks are JavaScript
  dk compose exec -T "$SERVICE" node -e '
    const fs = require("node:fs"), { DatabaseSync } = require("node:sqlite");
    fs.mkdirSync("/data/backups", { recursive: true });
    const file = `/data/backups/karaoke-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
    new DatabaseSync(process.env.KARAOKE_DB).exec(`VACUUM INTO '"'"'${file}'"'"'`);
    for (const old of fs.readdirSync("/data/backups").sort().reverse().slice(10))
      fs.rmSync(`/data/backups/${old}`);
    console.log(`Database backed up to ${file}`);' 2>/dev/null ||
    echo "  (No backup: the server isn't running. Carrying on.)"
}

start_latest() { dk compose up -d --no-build --pull never "$SERVICE" >/dev/null; }

# Run the image tagged karaoke-party:latest; if it isn't healthy, swap previous back
# and return 1.
go_live() {
  say "Restarting the server (phones reconnect by themselves)…"
  start_latest
  if wait_healthy; then
    say "Running: $(healthz)"
    return 0
  fi
  dk compose logs --tail 30 "$SERVICE" || true
  [ -n "$(image_id "$LOCAL:previous")" ] || die "The new version didn't come up. Its log is above."
  say "The new version didn't come up. Putting the old one back…"
  swap_previous
  start_latest
  if wait_healthy; then say "Back on: $(healthz)"; else say "The old version isn't answering either."; fi
  return 1
}
failed() { die "That version didn't start, so the old one is back. Its log is above."; }

swap_previous() {
  dk tag "$LOCAL:latest" "$LOCAL:swap"
  dk tag "$LOCAL:previous" "$LOCAL:latest"
  dk tag "$LOCAL:swap" "$LOCAL:previous"
  dk rmi "$LOCAL:swap" >/dev/null
}

# Make $1 the running version, keeping the current one as karaoke-party:previous.
switch_to() {
  local new="$1"
  if [ "$(image_id "$new")" = "$(image_id "$LOCAL:latest")" ]; then
    say "Already running that version ($(image_commit "$new"))."
    return 0
  fi
  backup_db
  local before
  before="$(image_id "$LOCAL:previous")"
  if [ -n "$(image_id "$LOCAL:latest")" ]; then dk tag "$LOCAL:latest" "$LOCAL:previous"; fi
  dk tag "$new" "$LOCAL:latest"
  if ! go_live; then
    # Rollback should still go where it went before this attempt, not to the broken one.
    if [ -n "$before" ]; then dk tag "$before" "$LOCAL:previous"; fi
    failed
  fi
  echo "  Undo with: ./scripts/update.sh rollback"
}

# latest → :latest, v1.2.3 → :1.2.3, a commit → :sha-abc1234, anything else as is.
remote_tag() {
  local ref="$1"
  if [[ "$ref" =~ ^v?([0-9]+\.[0-9]+\.[0-9]+)$ ]]; then echo "${BASH_REMATCH[1]}"
  elif [[ "$ref" =~ ^[0-9a-f]{7,40}$ ]]; then echo "sha-${ref:0:7}"
  else echo "$ref"
  fi
}

cmd_pull() {
  local image
  image="$REMOTE:$(remote_tag "${1:-latest}")"
  say "Downloading $image (only the layers that changed)…"
  dk pull "$image" || die "Couldn't download $image. Check the version with
  ./scripts/update.sh list, or build it here instead: ./scripts/update.sh --build ${1:-}"
  switch_to "$image"
  refresh_checkout "${1:-latest}"
}

cmd_build() {
  command -v git >/dev/null || die "--build needs git."
  git fetch -q origin
  local sha
  sha="$(git rev-parse --verify "${1:-origin/main}^{commit}" 2>/dev/null)" ||
    die "No commit called '${1:-origin/main}'."
  say "Building ${sha:0:7} here (a few minutes the first time, faster after)…"
  git archive "$sha" | dk build --build-arg "GIT_COMMIT=$sha" -t "$LOCAL:sha-${sha:0:7}" -
  switch_to "$LOCAL:sha-${sha:0:7}"
}

# After moving to the newest version, bring this checkout's scripts up to date too.
refresh_checkout() {
  [ "$1" = latest ] && [ -d .git ] || return 0
  if [ "$(git rev-parse --abbrev-ref HEAD)" = main ] && git diff --quiet HEAD 2>/dev/null; then
    git pull -q --ff-only origin main 2>/dev/null || true
  fi
}

cmd_rollback() {
  [ -n "$(image_id "$LOCAL:previous")" ] || die "Nothing to roll back to yet."
  say "Rolling back to $(image_commit "$LOCAL:previous")…"
  backup_db
  swap_previous
  go_live || failed
  echo "  Undo with: ./scripts/update.sh rollback"
}

cmd_status() {
  echo "Running:  $(healthz || echo 'not answering')"
  if [ -n "$(image_id "$LOCAL:previous")" ]; then
    echo "Rollback: commit $(image_commit "$LOCAL:previous") (./scripts/update.sh rollback)"
  else
    echo "Rollback: nothing yet (the first update keeps the current version for it)"
  fi
}

published_tags() {
  local token
  token="$(curl -fsS "https://ghcr.io/token?scope=repository:$REPO:pull" 2>/dev/null |
    sed -n 's/.*"token":"\([^"]*\)".*/\1/p')" || return 0
  curl -fsS -H "Authorization: Bearer $token" "https://ghcr.io/v2/$REPO/tags/list?n=1000" \
    2>/dev/null | tr ',' '\n' | tr -d '"[]{}' | sed 's/^tags://' || true
}

cmd_list() {
  local running tags
  running="$(image_commit "$LOCAL:latest")"
  tags="$(published_tags)"
  git fetch -q origin 2>/dev/null || true
  echo "Recent versions on main, newest first (* running, d = ready to download):"
  git log -15 --first-parent --format='%h %ad %s' --date=short origin/main | while read -r sha rest; do
    local mark=" " dl=" "
    [ "${sha:0:7}" = "$running" ] && mark="*"
    grep -qx "sha-${sha:0:7}" <<<"$tags" && dl="d"
    echo "$mark $dl ${sha:0:7}  $rest"
  done
  local releases
  releases="$(grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' <<<"$tags" | sort -V | tail -5 | tr '\n' ' ')"
  [ -n "$releases" ] && echo "Releases: $releases"
  echo "Pick one: ./scripts/update.sh <commit>, or --build <commit> for one without d."
}

main() {
  pick_docker
  keep_port
  case "${1:-latest}" in
    -h | --help | help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//' ;;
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
