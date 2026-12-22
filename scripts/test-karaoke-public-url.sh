#!/usr/bin/env bash
# Checks karaoke.sh's refresh_public_url on a scratch .env with a stubbed `ip`, so it
# needs no Docker. Run from the repository root.
set -euo pipefail
ROOT="$PWD"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/scripts/lib"
cp scripts/lib/public-url.sh "$T/scripts/lib/"
printf '#!/bin/sh\necho "1.1.1.1 via 192.168.2.1 dev wlp2s0 src 192.168.2.97 uid 0"\n' >"$T/bin/ip"
chmod +x "$T/bin/ip"
{
  echo 'die() { echo "$*" >&2; return 1; }'
  echo '. scripts/lib/public-url.sh'
  sed -n '/^say()/p' "$ROOT/karaoke.sh"
  sed -n '/^refresh_public_url() {/,/^}/p' "$ROOT/karaoke.sh"
} >"$T/f.sh"
cd "$T"

# check NAME ENV_LINE EXPECTED_RC EXPECTED_ENV [shell PUBLIC_URL]
check() {
  local name="$1" line="$2" rc_want="$3" env_want="$4" shell_url="${5:-}" rc=0 got
  printf '%s\n' "$line" >.env
  env PUBLIC_URL="$shell_url" PATH="$T/bin:$PATH" bash -c '. ./f.sh; refresh_public_url' >/dev/null || rc=$?
  got="$(cat .env)"
  if [ "$rc" != "$rc_want" ] || [ "$got" != "$env_want" ]; then
    echo "FAIL $name: rc=$rc (want $rc_want), .env=$got (want $env_want)" >&2
    exit 1
  fi
  echo "ok   $name"
}

check "stale LAN address is replaced" 'PUBLIC_URL=http://192.168.2.15:3967' 0 'PUBLIC_URL=http://192.168.2.97:3967'
check "same address is left" 'PUBLIC_URL=http://192.168.2.97:3967' 1 'PUBLIC_URL=http://192.168.2.97:3967'
check "export form and port are kept" 'export PUBLIC_URL=http://10.0.0.5:3000' 0 'export PUBLIC_URL=http://192.168.2.97:3000'
check "hostname is left" 'PUBLIC_URL=https://karaoke.example.com' 1 'PUBLIC_URL=https://karaoke.example.com'
check "no entry is left" '# nothing' 1 '# nothing'
check "shell PUBLIC_URL wins" 'PUBLIC_URL=http://192.168.2.15:3967' 1 'PUBLIC_URL=http://192.168.2.15:3967' http://example
