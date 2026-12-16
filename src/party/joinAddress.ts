// The join link the TV shows: the server's answer for this page's address (PUBLIC_URL,
// or this computer's Wi-Fi address instead of localhost), else the page's own origin.
// A failed lookup is retried with backoff, and TvApp asks again after each reconnect
// (the server may have restarted with another PUBLIC_URL).
import { useEffect, useSyncExternalStore } from "react";
import {
  JOIN_ADDRESS_PATH,
  JoinAddressSchema,
  type JoinAddress,
} from "@karaoke/shared";

const UNKNOWN: JoinAddress = { baseUrl: null, pageReachable: true };
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 30_000;

let current: JoinAddress = UNKNOWN;
let inflight: Promise<void> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
const listeners = new Set<() => void>();

function settle(next: JoinAddress) {
  failures = 0;
  current = next;
  listeners.forEach(l => l());
}

function scheduleRetry(fetchImpl: typeof fetch) {
  const delay = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** failures);
  failures += 1;
  retry = setTimeout(() => {
    retry = null;
    void refreshJoinAddress(fetchImpl);
  }, delay);
}

async function load(fetchImpl: typeof fetch): Promise<JoinAddress> {
  const res = await fetchImpl(JOIN_ADDRESS_PATH, { cache: "no-store" });
  if (!res.ok) throw new Error(`Join address failed (${res.status})`);
  return JoinAddressSchema.parse(await res.json());
}

/**
 * Asks the server for the join address. A failure keeps the last answer (or the
 * page's own address) and tries again later, doubling the wait up to 30 s.
 */
export function refreshJoinAddress(
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (retry) clearTimeout(retry);
  retry = null;
  inflight ??= load(fetchImpl)
    .then(settle, () => scheduleRetry(fetchImpl))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function currentJoinAddress(): JoinAddress {
  return current;
}

/** For tests. */
export function forgetJoinAddress(): void {
  if (retry) clearTimeout(retry);
  retry = null;
  inflight = null;
  failures = 0;
  current = UNKNOWN;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function joinUrl(roomCode: string, baseUrl: string | null): string {
  const origin =
    baseUrl ?? (typeof window === "undefined" ? "" : window.location.origin);
  return `${origin}/?room=${roomCode}`;
}

/** Looks the join address up whenever the TV (re)connects. */
export function useJoinAddressRefresh(connected: boolean): void {
  useEffect(() => {
    if (connected) void refreshJoinAddress();
  }, [connected]);
}

export type JoinLink = {
  url: string;
  /** The page's own host, when phones can't open it and the server knows no other. */
  unreachableHost: string | null;
};

export function useJoinLink(roomCode: string): JoinLink {
  const address = useSyncExternalStore(
    subscribe,
    currentJoinAddress,
    () => UNKNOWN
  );
  const stuck = address.baseUrl === null && !address.pageReachable;
  return {
    url: joinUrl(roomCode, address.baseUrl),
    unreachableHost:
      stuck && typeof window !== "undefined" ? window.location.host : null,
  };
}
