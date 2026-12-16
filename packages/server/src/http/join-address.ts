// The address phones should open, for the TV's QR code. Under Docker the server only
// sees the container's own addresses (172.17.x.x), which phones can't reach, so the
// owner sets PUBLIC_URL. Outside Docker, a TV page opened on localhost gets this
// computer's Wi-Fi address instead.
import { existsSync } from "node:fs";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";
import type { JoinAddress } from "@karaoke/shared";

type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;

export type JoinAddressOptions = {
  publicUrl: string | null;
  /** Used when the Host header names no port. */
  port: number;
  interfaces?: () => Interfaces;
  inContainer?: boolean;
};

/** Bridges, VPNs and virtual machines: never the address a phone on the Wi-Fi uses. */
const VIRTUAL =
  /^(docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|wg|utun|zt|tailscale|cni|flannel|podman)/;

/** True inside a Docker or Podman container. */
export function runningInContainer(): boolean {
  return existsSync("/.dockerenv") || existsSync("/run/.containerenv");
}

/** The host name and port of a Host header ("[::1]:3000" → "::1", "3000"). */
export function splitHost(host: string): { name: string; port: string | null } {
  const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(host);
  if (match) return { name: match[1].toLowerCase(), port: match[2] ?? null };
  const parts = host.split(":");
  if (parts.length > 2) return { name: host.toLowerCase(), port: null };
  return { name: parts[0].toLowerCase(), port: parts[1] ?? null };
}

export function isLoopback(name: string): boolean {
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name.startsWith("127.") ||
    name === "::1" ||
    name === "0.0.0.0"
  );
}

function isPrivate(address: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
}

/** This computer's Wi-Fi or Ethernet address, preferring a private (home network) one. */
export function lanAddress(interfaces: Interfaces): string | null {
  const candidates = Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, infos]) => infos ?? [])
    .filter(info => info.family === "IPv4" && !info.internal)
    .map(info => info.address);
  return candidates.find(isPrivate) ?? candidates[0] ?? null;
}

function ownAddresses(interfaces: Interfaces): Set<string> {
  return new Set(
    Object.values(interfaces).flatMap(infos =>
      (infos ?? []).map(info => info.address.toLowerCase())
    )
  );
}

/** Answers GET /api/join-address for the Host header the TV page was opened with. */
export function createJoinAddress(
  options: JoinAddressOptions
): (host: string | null) => JoinAddress {
  const interfaces = options.interfaces ?? networkInterfaces;
  const inContainer = options.inContainer ?? runningInContainer();
  return host => {
    if (options.publicUrl) {
      return { baseUrl: options.publicUrl, pageReachable: true };
    }
    const { name, port } = splitHost(host ?? "localhost");
    const nics = interfaces();
    const internal =
      isLoopback(name) || (inContainer && ownAddresses(nics).has(name));
    if (!internal) return { baseUrl: null, pageReachable: true };
    const lan = inContainer ? null : lanAddress(nics);
    return {
      baseUrl: lan ? `http://${lan}:${port ?? options.port}` : null,
      pageReachable: false,
    };
  };
}
