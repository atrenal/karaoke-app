# shellcheck shell=bash
# PUBLIC_URL for the Docker install: the address phones open, shown in the TV's QR
# code. The container only knows its own Docker address, so the scripts work it out
# here. Sourced by install-ubuntu.sh and update.sh (run from the repository root).

# Interfaces a phone on the Wi-Fi never reaches: Docker and VM bridges, and VPNs.
PUBLIC_URL_VIRTUAL_NIC='^(docker|br-|veth|virbr|lxcbr|lxdbr|vmnet|vboxnet|tun|tap|wg|utun|zt|tailscale|nordlynx|proton|cni|flannel|podman)'

# KEY's value in an env file, read the way Compose reads it: an optional "export",
# spaces around "=", quotes, a trailing " # comment". Empty when unset or empty.
env_file_value() {
  [ -f "$1" ] || return 0
  sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=[[:space:]]*//p" "$1" | tail -1 |
    sed -E "s/[[:space:]]+#.*$//; s/[[:space:]]+$//; s/^\"(.*)\"$/\\1/; s/^'(.*)'$/\\1/"
}

# An address worth showing: not loopback, not link-local (169.254.x.x, no DHCP).
public_url_usable_ip() {
  case "$1" in "" | 127.* | 169.254.*) return 1 ;; esac
}

public_url_real_nic() {
  [ -n "$1" ] && ! [[ "$1" =~ $PUBLIC_URL_VIRTUAL_NIC ]]
}

# This computer's Wi-Fi or Ethernet address: the default route's source when that
# route leaves through a real interface (not a VPN), else the first global address
# on one, else hostname -I without Docker's bridge ranges. "localhost" if none.
lan_address() {
  local dev="" ip=""
  read -r dev ip < <(ip -4 route get 1.1.1.1 2>/dev/null |
    sed -n -E 's/.* dev ([^ ]+).* src ([0-9.]+).*/\1 \2/p' | head -1) || true
  if public_url_real_nic "$dev" && public_url_usable_ip "$ip"; then
    echo "$ip"
    return
  fi
  while read -r dev ip; do
    if public_url_real_nic "$dev" && public_url_usable_ip "$ip"; then
      echo "$ip"
      return
    fi
  done < <(ip -4 -o addr show scope global 2>/dev/null | awk '{ split($4, a, "/"); print $2, a[1] }')
  ip="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9.]+$' |
    grep -v -E '^(127\.|169\.254\.|172\.(1[7-9]|2[0-9]|3[01])\.)' | head -1)" || true
  echo "${ip:-localhost}"
}

# Install: PUBLIC_URL from the shell or .env wins. Otherwise it becomes
# http://IP:PORT and is saved in .env, where it can be changed later.
pick_public_url() {
  local ip="$1" port="$2" saved
  [ -z "${PUBLIC_URL:-}" ] || return 0
  saved="$(env_file_value .env PUBLIC_URL)"
  if [ -n "$saved" ]; then
    export PUBLIC_URL="$saved"
    return 0
  fi
  [ "$ip" != localhost ] || return 0
  export PUBLIC_URL="http://$ip:$port"
  printf '\n# The address phones open, shown in the TV QR code. Change it if this\n# computer'"'"'s address changes, then run ./scripts/update.sh.\nPUBLIC_URL=%s\n' \
    "$PUBLIC_URL" >>.env
  echo "Saved PUBLIC_URL=$PUBLIC_URL in .env. Change it there if this computer's address changes."
}

# Update: keep the running container's PUBLIC_URL (given as $1) unless the shell or
# .env sets one, and say where it came from.
keep_public_url() {
  [ -z "${PUBLIC_URL:-}" ] || return 0
  [ -z "$(env_file_value .env PUBLIC_URL)" ] || return 0
  [ -n "$1" ] || return 0
  export PUBLIC_URL="$1"
  echo "  Keeping PUBLIC_URL=$1 from the running container. To change it, set PUBLIC_URL in .env."
}
