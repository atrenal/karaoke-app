// What a device remembers between visits. Tokens are secrets: they stay in this
// browser's storage and are only ever sent back to the party server.
import { RoomCodeSchema } from "@karaoke/shared";

export type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEYS = {
  guestToken: "karaoke.guestToken",
  hostToken: "karaoke.hostToken",
  roomCode: "karaoke.roomCode",
  reloadedFor: "karaoke.reloadedForContract",
} as const;

/** A storage that forgets everything: private mode, or no window (SSR, tests). */
export function memoryStorage(): KeyValue {
  const values = new Map<string, string>();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: key => void values.delete(key),
  };
}

function slot(storage: KeyValue, key: string) {
  return {
    get: () => storage.getItem(key),
    set: (value: string) => storage.setItem(key, value),
    clear: () => storage.removeItem(key),
  };
}

export type PartyStore = ReturnType<typeof createPartyStore>;

export function createPartyStore(local: KeyValue, session: KeyValue) {
  return {
    guestToken: slot(local, KEYS.guestToken),
    hostToken: slot(local, KEYS.hostToken),
    roomCode: slot(local, KEYS.roomCode),
    /** Which server contract version this tab already reloaded for. */
    reloadedFor: slot(session, KEYS.reloadedFor),
  };
}

/** The room code from a `?room=` link, normalised, or null when absent or malformed. */
export function roomCodeFromUrl(search: string): string | null {
  const raw = new URLSearchParams(search).get("room");
  const parsed = RoomCodeSchema.safeParse(raw ?? "");
  return parsed.success ? parsed.data : null;
}
