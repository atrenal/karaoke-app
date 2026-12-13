"use client";

// Phone side of cheering: taps are counted locally and flushed as one unacked,
// lossy batch (PartyConnection.cheer) every batchIntervalMs, never more than
// maxTapsPerBatch at a time.
import { useCallback, useEffect, useRef } from "react";
import { CHEER_RULES, type CheerEmoji } from "@karaoke/shared";
import type { PartyConnection } from "./connection";

type Counts = Partial<Record<CheerEmoji, number>>;

/** Takes up to `max` taps out of `counts`; returns the batch and what's left. */
export function takeBatch(
  counts: Counts,
  max = CHEER_RULES.maxTapsPerBatch
): { batch: Counts; rest: Counts } {
  const batch: Counts = {};
  const rest: Counts = {};
  let room = max;
  for (const [emoji, n] of Object.entries(counts) as [CheerEmoji, number][]) {
    const take = Math.min(n, room);
    if (take > 0) batch[emoji] = take;
    if (n - take > 0) rest[emoji] = n - take;
    room -= take;
  }
  return { batch, rest };
}

export function useCheering(connection: PartyConnection | null) {
  const pending = useRef<Counts>({});
  useEffect(() => {
    if (!connection) return;
    const id = setInterval(() => {
      const { batch, rest } = takeBatch(pending.current);
      pending.current = rest;
      if (Object.keys(batch).length > 0) connection.cheer(batch);
    }, CHEER_RULES.batchIntervalMs);
    return () => clearInterval(id);
  }, [connection]);
  return useCallback((emoji: CheerEmoji) => {
    pending.current = {
      ...pending.current,
      [emoji]: (pending.current[emoji] ?? 0) + 1,
    };
  }, []);
}
