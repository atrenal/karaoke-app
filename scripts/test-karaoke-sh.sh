#!/usr/bin/env bash
# Tests for ./karaoke.sh against a stand-in `docker` (and `sudo`, `ip`): which Docker
# and git commands each subcommand runs, and how it fails. No Docker needed; CI runs
# it in update-script.yml, and the real-Docker run is the karaoke-sh job there.
#
#   ./scripts/test-karaoke-sh.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
STUB="$WORK/stub"
APP="$WORK/app"
export STUB
mkdir -p "$STUB/bin"

# docker: state comes from files in $STUB; every call is logged to $STUB/calls.
cat >"$STUB/bin/docker" <<'EOF'
#!/usr/bin/env bash
state() { cat "$STUB/$1" 2>/dev/null || echo "$2"; }
echo "docker $* port=${KARAOKE_PORT:-}" >>"$STUB/calls"
container="$(state container running)"
case "$*" in
  info)
    case "$(state info ok)" in
      ok) exit 0 ;;
      denied) [ -n "${STUB_SUDO:-}" ] && exit 0
        echo "permission denied while trying to connect to the Docker daemon socket" >&2; exit 1 ;;
      down) echo "Cannot connect to the Docker daemon. Is the docker daemon running?" >&2; exit 1 ;;
    esac ;;
  "compose version") [ "$(state compose v2)" = v2 ] || { echo "docker: 'compose' is not a docker command." >&2; exit 1; } ;;
  "inspect karaoke-party") [ "$container" != none ] || exit 1 ;;
  *"{{.State.Running}}"*) [ "$container" != none ] || exit 1
    [ "$container" = running ] && echo true || echo false ;;
  *"{{.RestartCount}}"*) echo 0 ;;
  *PortBindings*) [ "$container" != none ] || exit 1; state port 8080 ;;
  *"{{range .Config.Env}}"*) state env "" ;;
  "port karaoke-party 3000/tcp") echo "0.0.0.0:$(state port 8080)" ;;
  "compose exec -T karaoke-party wget"*)
    [ "$container" = running ] && [ "$(state health ok)" = ok ] && echo '{"ok":true}' || exit 1 ;;
  "compose logs karaoke-party") echo "party ready, room code WXYZ" ;;
  "compose logs --tail"*) echo "LOG TAIL" ;;
  "compose stop"*) echo stopped >"$STUB/container" ;;
  "compose up"*) [ "$(state up_result running)" = running ] && echo running >"$STUB/container" ||
      echo stopped >"$STUB/container" ;;
  "compose exec -T karaoke-party node"*) echo "[QR]" ;;
esac
EOF
cat >"$STUB/bin/sudo" <<'EOF'
#!/usr/bin/env bash
STUB_SUDO=1 exec "$@"
EOF
cat >"$STUB/bin/ip" <<'EOF'
#!/usr/bin/env bash
echo "1.1.1.1 via 192.168.1.1 dev wlan0 src $(cat "$STUB/lan_ip" 2>/dev/null || echo 192.168.1.50) uid 1000"
EOF
chmod +x "$STUB/bin/"*
export PATH="$STUB/bin:$PATH" KARAOKE_WAIT_SECONDS=4
unset KARAOKE_PORT PUBLIC_URL KARAOKE_UPDATE_ANY_BRANCH

git() { command git -c user.email=test@example.com -c user.name=test "$@"; }

# The app: karaoke.sh and its library in a git clone of a local "origin", with
# install and update scripts that only say they ran.
git init -q -b main "$WORK/origin"
mkdir -p "$WORK/origin/scripts/lib"
cp "$ROOT/karaoke.sh" "$WORK/origin/"
cp "$ROOT/scripts/lib/public-url.sh" "$WORK/origin/scripts/lib/"
for s in install-ubuntu update; do
  # shellcheck disable=SC2016 # expanded by the stand-in script
  printf '#!/bin/sh\necho "RAN %s.sh $* port=${KARAOKE_PORT:-}"\n' "$s" >"$WORK/origin/scripts/$s.sh"
  chmod +x "$WORK/origin/scripts/$s.sh"
done
git -C "$WORK/origin" add -A
git -C "$WORK/origin" commit -qm initial
git clone -q "$WORK/origin" "$APP"

PASS=0
FAIL=0
OUT=""
STATUS=0
# reset: a fresh stand-in state (running server, port 8080, no .env).
reset() {
  rm -f "$STUB"/{calls,container,info,compose,health,port,env,up_result,lan_ip} "$APP/.env"
  : >"$STUB/calls"
}
run() {
  STATUS=0
  OUT="$(cd "$APP" && ./karaoke.sh "$@" 2>&1)" || STATUS=$?
  OUT="$(printf '%s' "$OUT" | sed 's/\x1b\[[0-9;]*m//g')"
}
check() {
  local name="$1"
  shift
  if "$@"; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    printf 'FAIL: %s\n--- output (exit %s):\n%s\n--- docker calls:\n%s\n\n' \
      "$name" "$STATUS" "$OUT" "$(cat "$STUB/calls")"
  fi
}
out_has() { [[ "$OUT" == *"$1"* ]]; }
called() { grep -q -- "$1" "$STUB/calls"; }
ok() { [ "$STATUS" -eq 0 ]; }
failed() { [ "$STATUS" -ne 0 ]; }

reset; run --help
check "help prints the commands" out_has "./karaoke.sh restart"
check "help runs no docker" test ! -s "$STUB/calls"

reset; echo stopped >"$STUB/container"; run start --help
check "start --help doesn't start" eval '! called "compose up"'
check "start --help prints the commands" out_has "./karaoke.sh logs"

reset; run start now
check "start rejects arguments" failed
check "start rejects arguments: message" out_has "Unexpected argument: now"

reset; run bogus
check "unknown command fails" failed

reset; echo stopped >"$STUB/container"; run start
check "start: starts a stopped server" ok
check "start: compose up with the container's port" called "compose up -d --no-build --pull never karaoke-party port=8080"
check "start: prints links" out_has "Phone:  http://192.168.1.50:8080/?room=WXYZ"

reset; echo none >"$STUB/container"; printf 'KARAOKE_PORT=8088\n' >"$APP/.env"; run start
check "start: not installed runs the installer" out_has "RAN install-ubuntu.sh"
check "start: installer gets the port from .env" out_has "port=8088"

reset; run start
check "start: already running" out_has "Already running."
check "start: running server is not recreated" eval '! called "compose up"'

reset; echo stopped >"$STUB/container"; echo stopped >"$STUB/up_result"; run start
check "start: a server that stops fails fast" failed
check "start: shows the log" out_has "LOG TAIL"

reset; echo none >"$STUB/compose"; run status
check "compose v1 only: fails" failed
check "compose v1 only: says Compose v2" out_has "Compose v2"

reset; echo down >"$STUB/info"; run status
check "daemon down: says not running" out_has "installed but not running"

reset; echo denied >"$STUB/info"; run status
check "permission denied: falls back to sudo" ok
check "permission denied: says so" out_has "Using sudo for Docker"

reset; printf 'PUBLIC_URL=http://192.168.1.50:8080/\n' >"$STUB/env"; run status
check "status: links without a double slash" out_has "TV:     http://192.168.1.50:8080/tv?room=WXYZ"

reset; run stop
check "stop: compose stop" called "compose stop karaoke-party"
reset; echo stopped >"$STUB/container"; run stop
check "stop: already stopped" out_has "isn't running"

reset; run restart
check "restart: recreates to reload .env" called "compose up -d --no-build --pull never --force-recreate karaoke-party port=8080"
check "restart: ok" ok

reset; echo none >"$STUB/container"; run restart
check "restart: not installed" out_has "no party server yet"

reset; printf 'PUBLIC_URL=http://192.168.1.20:8080\n' >"$APP/.env"; echo 192.168.1.77 >"$STUB/lan_ip"; run restart
check "restart: stale PUBLIC_URL is refreshed" grep -q '^PUBLIC_URL=http://192.168.1.77:8080$' "$APP/.env"
reset; printf 'PUBLIC_URL=http://party.example.com\n' >"$APP/.env"; echo 192.168.1.77 >"$STUB/lan_ip"; run restart
check "restart: a hostname PUBLIC_URL stays" grep -q '^PUBLIC_URL=http://party.example.com$' "$APP/.env"

reset; run logs lots
check "logs: rejects a non-number" failed
reset; run logs 20
check "logs: follows with the line count" called "compose logs -f --tail 20 karaoke-party"

reset; run update --image abc1234
check "update --image hands off to update.sh" out_has "RAN update.sh abc1234"
reset; run rollback
check "rollback hands off to update.sh" out_has "RAN update.sh rollback"

# update: main only, clean tree, fast-forward, then the installer with the port kept.
reset
git -C "$APP" switch -q -c feature
git -C "$APP" push -q -u origin feature
run update
check "update: refuses off main" out_has "not main"
check "update: off main runs nothing" eval '! out_has "RAN install-ubuntu.sh"'
STATUS=0; OUT="$(cd "$APP" && KARAOKE_UPDATE_ANY_BRANCH=yes ./karaoke.sh update 2>&1)" || STATUS=$?
check "update: KARAOKE_UPDATE_ANY_BRANCH=yes goes ahead" out_has "RAN install-ubuntu.sh"
git -C "$APP" switch -q main
echo change >>"$APP/karaoke.sh"
run update
check "update: refuses over local changes" out_has "local changes"
git -C "$APP" checkout -q karaoke.sh
echo new >"$WORK/origin/NEWS"
git -C "$WORK/origin" add NEWS
git -C "$WORK/origin" commit -qm "Add news"
run update
check "update: pulls the new commit" test -f "$APP/NEWS"
check "update: lists it" out_has "Add news"
check "update: rebuilds with the port kept" out_has "RAN install-ubuntu.sh  port=8080"

echo "karaoke.sh: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
