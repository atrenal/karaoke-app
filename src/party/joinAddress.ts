// The join link the TV shows: the server's answer for this page's address (PUBLIC_URL,
// or this computer's Wi-Fi address instead of localhost), else the page's own origin.
import { useEffect, useState } from "react";
import {
  JOIN_ADDRESS_PATH,
  JoinAddressSchema,
  type JoinAddress,
} from "@karaoke/shared";

const UNKNOWN: JoinAddress = { baseUrl: null, pageReachable: true };

let cached: Promise<JoinAddress> | null = null;

/** Asks the server once per page; any failure falls back to the page's own address. */
export function fetchJoinAddress(
  fetchImpl: typeof fetch = fetch
): Promise<JoinAddress> {
  cached ??= fetchImpl(JOIN_ADDRESS_PATH, { cache: "no-store" })
    .then(async res =>
      res.ok ? JoinAddressSchema.parse(await res.json()) : UNKNOWN
    )
    .catch(() => UNKNOWN);
  return cached;
}

/** For tests. */
export function forgetJoinAddress(): void {
  cached = null;
}

export function joinUrl(roomCode: string, baseUrl: string | null): string {
  const origin =
    baseUrl ?? (typeof window === "undefined" ? "" : window.location.origin);
  return `${origin}/?room=${roomCode}`;
}

export type JoinLink = {
  url: string;
  /** The page's own host, when phones can't open it and the server knows no other. */
  unreachableHost: string | null;
};

export function useJoinLink(roomCode: string): JoinLink {
  const [address, setAddress] = useState<JoinAddress>(UNKNOWN);
  useEffect(() => {
    let live = true;
    void fetchJoinAddress().then(a => live && setAddress(a));
    return () => {
      live = false;
    };
  }, []);
  const stuck = address.baseUrl === null && !address.pageReachable;
  return {
    url: joinUrl(roomCode, address.baseUrl),
    unreachableHost:
      stuck && typeof window !== "undefined" ? window.location.host : null,
  };
}
