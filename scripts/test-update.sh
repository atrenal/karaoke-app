#!/usr/bin/env bash
# Runs scripts/update.sh through its update, rollback and failure paths against a
# throwaway registry (localhost:5000) and small stand-in images that answer /healthz
# like the real server, so it takes seconds rather than real builds. CI runs it
# (.github/workflows/update-script.yml). It replaces the karaoke-party container and
# images and the compose volume, so outside CI it needs an explicit opt-in and refuses
# to run where a party is installed:
#
#   KARAOKE_TEST_UPDATE=yes ./scripts/test-update.sh
set -euo pipefail

cd "$(dirname "$0")/.."
if [ "${CI:-}" != true ]; then
  [ "${KARAOKE_TEST_UPDATE:-}" = yes ] ||
    { echo "This test deletes the karaoke-party container, images and volume. Run it with KARAOKE_TEST_UPDATE=yes." >&2; exit 2; }
  project="$(basename "$PWD" | tr '[:upper:]' '[:lower:]')"
  if docker container inspect karaoke-party >/dev/null 2>&1 ||
    docker volume inspect "${project}_karaoke-data" >/dev/null 2>&1; then
    echo "A karaoke-party container or volume exists here; refusing to replace a real party." >&2
    exit 2
  fi
fi
R=localhost:5000/test/karaoke-party
export KARAOKE_REMOTE_IMAGE=$R KARAOKE_UPDATE_TIMEOUT=20
U=./scripts/update.sh
FAILS=0
OUT=""

step() { printf '\n\033[1;36m### %s\033[0m\n' "$*"; }
pass() { printf '\033[32mPASS\033[0m %s\n' "$*"; }
fail() { printf '\033[31mFAIL\033[0m %s\n' "$*"; FAILS=$((FAILS + 1)); }
# run <expected exit: 0 or 1> <args…>: runs update.sh, keeps its output in $OUT.
run() {
  local want="$1" code=0
  shift
  OUT="$("$U" "$@" 2>&1)" || code=$?
  printf '%s\n' "$OUT" | grep -E '==>|Error|backed|No backup' || true
  if { [ "$want" = 0 ] && [ "$code" = 0 ]; } || { [ "$want" = 1 ] && [ "$code" != 0 ]; }; then
    pass "update.sh $* exited $code"
  else
    fail "update.sh $* exited $code, expected $([ "$want" = 0 ] && echo 0 || echo non-zero)"
  fi
}
expect_out() { if grep -q -- "$1" <<<"$OUT"; then pass "says '$1'"; else fail "doesn't say '$1'"; fi; }
running() { docker compose exec -T karaoke-party wget -q -T 3 -O - http://127.0.0.1:3000/healthz 2>/dev/null | sed -n 's/.*"commit":"\([^"]*\)".*/\1/p' || true; }
rows() { docker compose exec -T karaoke-party wget -q -T 3 -O - http://127.0.0.1:3000/healthz 2>/dev/null | sed -n 's/.*"rows":\([0-9]*\).*/\1/p' || true; }
expect_running() { local c; c="$(running)"; if [ "$c" = "$1" ]; then pass "running $1"; else fail "running '${c}', expected $1"; fi; }
previous() { docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' karaoke-party:previous 2>/dev/null | sed -n 's/^GIT_COMMIT=//p' | cut -c1-7 || true; }
expect_previous() { local p; p="$(previous)"; if [ "$p" = "$1" ]; then pass "rollback target '${1:-none}'"; else fail "rollback target '${p:-none}', expected '${1:-none}'"; fi; }

cleanup() {
  docker compose down -v >/dev/null 2>&1 || true
  docker rm -f karaoke-update-registry >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
WORK="$(mktemp -d)"
trap cleanup EXIT

step "Stand-in images: 0000000 (installed), aaaaaaa and ccccccc (good), bbbbbbb (crashes), ddddddd (never answers)"
cat >"$WORK/server.js" <<'EOF'
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.env.KARAOKE_DB);
db.exec("CREATE TABLE IF NOT EXISTS boots (at TEXT); INSERT INTO boots VALUES (datetime())");
const rows = () => db.prepare("SELECT count(*) AS n FROM boots").get().n;
require("node:http")
  .createServer((_, res) => res.end(JSON.stringify({ ok: true, commit: process.env.GIT_COMMIT.slice(0, 7), rows: rows() })))
  .listen(3000);
EOF
cat >"$WORK/Dockerfile" <<'EOF'
FROM node:24-alpine
WORKDIR /app
COPY server.js .
RUN mkdir /data && chown node /data
USER node
ENV KARAOKE_DB=/data/karaoke.db
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=$GIT_COMMIT
ARG CMD="node server.js"
ENV CMD=$CMD
CMD ["sh", "-c", "exec $CMD"]
EOF
docker rm -f karaoke-update-registry >/dev/null 2>&1 || true
docker run -d --name karaoke-update-registry -p 127.0.0.1:5000:5000 registry:2 >/dev/null
docker compose down -v >/dev/null 2>&1 || true
docker image rm -f karaoke-party:latest karaoke-party:previous >/dev/null 2>&1 || true
docker build -q --build-arg GIT_COMMIT=0000000 -t karaoke-party:latest "$WORK" >/dev/null
for c in aaaaaaa bbbbbbb ccccccc ddddddd; do
  cmd="node server.js"
  [ "$c" = bbbbbbb ] && cmd="exit 1"
  [ "$c" = ddddddd ] && cmd="sleep 1000"
  docker build -q --build-arg "GIT_COMMIT=$c" --build-arg "CMD=$cmd" -t "$R:sha-$c" "$WORK" >/dev/null
  docker push -q "$R:sha-$c" >/dev/null
  docker image rm "$R:sha-$c" >/dev/null
done
KARAOKE_PORT=8089 docker compose up -d --no-build >/dev/null 2>&1
sleep 3
expect_running 0000000

step "Arguments"
KARAOKE_UPDATE_TIMEOUT=abc run 1 status
expect_out "KARAOKE_UPDATE_TIMEOUT must be whole seconds"
run 1 --nope
run 1 a b
run 0 --help
run 1 abc

step "A first update to a version that crashes rolls back and leaves no rollback target"
run 1 bbbbbbb
expect_out "the old one is back"
expect_running 0000000
expect_previous ""

step "A good update keeps the port and the data, and backs up first"
before="$(rows)"
run 0 aaaaaaa
expect_out "Database backed up"
expect_running aaaaaaa
expect_previous 0000000
if [ "$(rows)" -gt "$before" ]; then pass "data kept ($before → $(rows) boots)"; else fail "data lost"; fi
port="$(docker port karaoke-party 3000/tcp | head -1 | sed 's/.*://')"
if [ "$port" = 8089 ]; then pass "port kept"; else fail "port $port, expected 8089"; fi

step "The same version again does nothing"
run 0 aaaaaaa
expect_out "Already running"

step "Rollback swaps back and forth"
run 0 rollback
expect_running 0000000
expect_previous aaaaaaa
run 0 rollback
expect_running aaaaaaa
expect_previous 0000000

step "A failed backup changes nothing"
docker compose exec -T karaoke-party sh -c 'mv /data/backups /data/backups.keep && touch /data/backups'
run 1 ccccccc
expect_out "Couldn't back up"
expect_running aaaaaaa
docker compose exec -T karaoke-party sh -c 'rm /data/backups && mv /data/backups.keep /data/backups'

step "A version that never answers is rolled back, and rollback still goes where it did"
run 1 ddddddd
expect_out "the old one is back"
expect_running aaaaaaa
expect_previous 0000000

step "A stopped server on the current version is started, not skipped"
docker compose stop >/dev/null 2>&1
run 0 aaaaaaa
expect_out "No backup: the server isn't running"
expect_running aaaaaaa

step "A restart that fails (port taken) isn't reported as a success"
KARAOKE_PORT=5000 run 1 ccccccc
docker compose up -d --no-build >/dev/null 2>&1 || true
run 0 ccccccc
expect_running ccccccc
expect_previous aaaaaaa

step "Status, list and the lock"
run 0 status
expect_out "Rollback: commit aaaaaaa"
run 0 list
exec 9>.update.lock
flock 9
run 1 status
expect_out "Another update or install is running"
exec 9>&-

step "Backups: at most 10 kept, other files left alone"
docker compose exec -T karaoke-party sh -c 'mkdir -p /data/backups/keep-me
  for i in 01 02 03 04 05 06 07 08 09 10 11 12; do touch "/data/backups/karaoke-2000-01-$i.db"; done'
run 0 rollback
n="$(docker compose exec -T karaoke-party sh -c 'ls /data/backups | grep -c "^karaoke-"')"
if [ "$n" = 10 ]; then pass "10 backups kept"; else fail "$n backups kept, expected 10"; fi
if docker compose exec -T karaoke-party test -d /data/backups/keep-me; then pass "other files kept"; else fail "pruned a non-backup"; fi

echo
if [ "$FAILS" = 0 ]; then echo "All update.sh checks passed."; else echo "$FAILS update.sh check(s) failed."; exit 1; fi
