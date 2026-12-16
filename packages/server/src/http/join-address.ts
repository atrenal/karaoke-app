// The address phones should open, for the TV's QR code. Under Docker the server only
// sees the container's own addresses (172.17.x.x), which phones can't reach, so the
// owner sets PUBLIC_URL. Outside Docker (or with host networking), a TV page opened
// on localhost gets this computer's Wi-Fi address instead.
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";
import type { JoinAddress } from "@karaoke/shared";

export type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;

export type JoinAddressOptions = {
  publicUrl: string | null;
  /** Used when the Host header names no port. */
  port: number;
  interfaces?: () => Interfaces;
  inContainer?: boolean;
};

/** Bridges, VPNs and virtual machines (Linux, macOS and Windows names). */
const VIRTUAL =
  /^(docker|br-|veth|virbr|lxcbr|lxdbr|vmnet|vboxnet|tun|tap|wg|utun|zt|tailscale|nordlynx|cni|flannel|podman|vethernet|virtualbox|vmware|hyper-v|wireguard|zerotier|npcap)/i;

/** Interfaces that only exist on the host: seen from a container, it shares the host's network. */
const HOST_ONLY = /^(docker\d|br-|veth|cni|flannel|podman\d)/;

const CONTAINER_CGROUP = /docker|kubepods|containerd|libpod/;

function cgroupSaysContainer(): boolean {
  try {
    return CONTAINER_CGROUP.test(readFileSync("/proc/1/cgroup", "utf8"));
  } catch {
    return false;
  }
}

/** True inside a Docker, Podman or Kubernetes container. */
export function runningInContainer(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    existsSync("/.dockerenv") ||
    existsSync("/run/.containerenv") ||
    Boolean(env.KUBERNETES_SERVICE_HOST) ||
    cgroupSaysContainer()
  );
}

/** The host name and port of a Host header ("[::1]:3000" → "::1", "3000"). */
export function splitHost(host: string): { name: string; port: string | null } {
  const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(host.trim());
  if (match) return { name: match[1].toLowerCase(), port: match[2] ?? null };
  const parts = host.trim().split(":");
  if (parts.length > 2) return { name: host.trim().toLowerCase(), port: null };
  return {
    name: parts[0].toLowerCase().replace(/\.$/, ""),
    port: parts[1] ?? null,
  };
}

export function isLoopback(host: string): boolean {
  const name = host.toLowerCase().replace(/^::ffff:/, "");
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name.startsWith("127.") ||
    name === "0.0.0.0" ||
    /^(0{0,4}:){2,7}0{0,3}1$/.test(name)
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
    .map(info => info.address)
    .filter(address => !address.startsWith("169.254."));
  return candidates.find(isPrivate) ?? candidates[0] ?? null;
}

function ownAddresses(interfaces: Interfaces): Set<string> {
  return new Set(
    Object.values(interfaces).flatMap(infos =>
      (infos ?? []).map(info => info.address.toLowerCase())
    )
  );
}

/** In a container with its own network (not --network host), whose addresses phones can't reach. */
export function isolated(
  interfaces: Interfaces,
  inContainer: boolean
): boolean {
  return inContainer && !Object.keys(interfaces).some(n => HOST_ONLY.test(n));
}

/** True when phones can't open a page on this host name. */
function unreachable(name: string, nics: Interfaces, boxed: boolean): boolean {
  return isLoopback(name) || (boxed && ownAddresses(nics).has(name));
}

function urlHostName(url: string): string {
  return splitHost(new URL(url).host).name;
}

/** Why PUBLIC_URL can't work (localhost or the container's own address), or null. */
export function publicUrlProblem(
  publicUrl: string,
  nics: Interfaces = networkInterfaces(),
  inContainer: boolean = runningInContainer()
): string | null {
  if (!unreachable(urlHostName(publicUrl), nics, isolated(nics, inContainer))) {
    return null;
  }
  return `PUBLIC_URL ${publicUrl} is an address phones can't open; use this computer's Wi-Fi address. Ignoring it`;
}

/** Answers GET /api/join-address for the Host header the TV page was opened with. */
export function createJoinAddress(
  options: JoinAddressOptions
): (host: string | null) => JoinAddress {
  const interfaces = options.interfaces ?? networkInterfaces;
  const inContainer = options.inContainer ?? runningInContainer();
  return host => {
    const nics = interfaces();
    const boxed = isolated(nics, inContainer);
    const { publicUrl } = options;
    if (publicUrl && !unreachable(urlHostName(publicUrl), nics, boxed)) {
      return { baseUrl: publicUrl, pageReachable: true };
    }
    const { name, port } = splitHost(host ?? "localhost");
    if (!unreachable(name, nics, boxed)) {
      return { baseUrl: null, pageReachable: true };
    }
    const lan = boxed ? null : lanAddress(nics);
    return {
      baseUrl: lan ? `http://${lan}:${port ?? options.port}` : null,
      pageReachable: false,
    };
  };
}
