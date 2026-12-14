// Wires a PartyConnection to the real browser: Socket.IO, storage, timers, reload.
import { io } from "socket.io-client";
import type { Screen } from "@karaoke/shared";
import { PartyConnection, type PartyEnv } from "./connection";
import {
  createPartyStore,
  memoryStorage,
  roomCodeFromUrl,
  type KeyValue,
} from "./storage";

/** Storage can throw (private mode, blocked cookies): fall back to memory. */
function browserStorage(kind: "localStorage" | "sessionStorage"): KeyValue {
  try {
    const storage = window[kind];
    storage.getItem("karaoke.probe");
    return storage;
  } catch {
    return memoryStorage();
  }
}

async function serverContract(): Promise<number | null> {
  try {
    const res = await fetch("/api/config", { cache: "no-store" });
    const body = (await res.json()) as { contractVersion?: unknown };
    return typeof body.contractVersion === "number"
      ? body.contractVersion
      : null;
  } catch {
    return null;
  }
}

export const browserEnv: PartyEnv = {
  now: () => Date.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
  serverContract,
  reload: () => window.location.reload(),
};

export type BrowserParty = { connection: PartyConnection; close(): void };

export function openBrowserParty(screen: Screen): BrowserParty {
  const store = createPartyStore(
    browserStorage("localStorage"),
    browserStorage("sessionStorage")
  );
  const linked = roomCodeFromUrl(window.location.search);
  if (linked) store.roomCode.set(linked);
  const socket = io({ transports: ["websocket", "polling"] });
  const connection = new PartyConnection(socket, screen, store, browserEnv);
  connection.start();
  return {
    connection,
    close() {
      connection.stop();
      socket.disconnect();
    },
  };
}

/** This device's guest and host tokens, either of which lets it search YouTube. */
export function storedPartyTokens(): string[] {
  const store = createPartyStore(
    browserStorage("localStorage"),
    browserStorage("sessionStorage")
  );
  return [store.guestToken.get(), store.hostToken.get()].filter(
    (t): t is string => Boolean(t)
  );
}
