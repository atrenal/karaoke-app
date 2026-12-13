// "My Songs": the tracks this guest has queued, with favourites, kept on the phone.
// Keyed by guest id, so two guests on one browser keep separate lists.
import { TrackSchema, type Track } from "@karaoke/shared";
import { z } from "zod";
import type { KeyValue } from "./storage";

export type HistoryEntry = {
  track: Track;
  lastQueuedAt: number;
  favorite: boolean;
};

const EntrySchema = z.object({
  track: TrackSchema,
  lastQueuedAt: z.number(),
  favorite: z.boolean(),
});

export const HISTORY_LIMIT = 50;

const keyFor = (guestId: string) => `karaoke.history.${guestId}`;

/** Entries that no longer match the contract (old app versions) are dropped. */
export function loadHistory(
  storage: KeyValue,
  guestId: string
): HistoryEntry[] {
  try {
    const raw: unknown = JSON.parse(storage.getItem(keyFor(guestId)) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap(item => {
      const parsed = EntrySchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

export function saveHistory(
  storage: KeyValue,
  guestId: string,
  entries: readonly HistoryEntry[]
): void {
  storage.setItem(keyFor(guestId), JSON.stringify(entries));
}

/** Moves the track to the front, keeping its favourite flag. */
export function recordQueued(
  entries: readonly HistoryEntry[],
  track: Track,
  at: number
): HistoryEntry[] {
  const existing = entries.find(e => e.track.id === track.id);
  const entry = {
    track,
    lastQueuedAt: at,
    favorite: existing?.favorite ?? false,
  };
  return [entry, ...entries.filter(e => e.track.id !== track.id)].slice(
    0,
    HISTORY_LIMIT
  );
}

export function toggleFavorite(
  entries: readonly HistoryEntry[],
  trackId: string
): HistoryEntry[] {
  return entries.map(e =>
    e.track.id === trackId ? { ...e, favorite: !e.favorite } : e
  );
}
