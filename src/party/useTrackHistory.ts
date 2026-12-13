"use client";

import { useCallback, useEffect, useState } from "react";
import type { Track } from "@karaoke/shared";
import {
  loadHistory,
  recordQueued,
  saveHistory,
  toggleFavorite,
  type HistoryEntry,
} from "./history";

/** This guest's queued songs and favourites, kept in localStorage. */
export function useTrackHistory(guestId: string | null) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    setEntries(guestId ? loadHistory(window.localStorage, guestId) : []);
  }, [guestId]);

  const change = useCallback(
    (fn: (prev: HistoryEntry[]) => HistoryEntry[]) => {
      if (!guestId) return;
      setEntries(prev => {
        const next = fn(prev);
        saveHistory(window.localStorage, guestId, next);
        return next;
      });
    },
    [guestId]
  );

  return {
    entries,
    record: (track: Track) =>
      change(prev => recordQueued(prev, track, Date.now())),
    toggle: (trackId: string) => change(prev => toggleFavorite(prev, trackId)),
  };
}
