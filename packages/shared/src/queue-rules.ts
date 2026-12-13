// Queue placement: the per-singer limit, fair rotation with the coming-soon lock-in,
// and wait estimates.
import { PARTY_RULES } from "./config.ts";

/** The parts of a queue item the rules look at. */
export type Slot = { guestId: string; status: string };

const COUNTED_STATUSES = new Set(["pending", "on-stage"]);

/** Songs counted against the per-singer limit: pending plus the one on stage. */
export function singerLoad(items: readonly Slot[], guestId: string): number {
  return items.filter(
    i => i.guestId === guestId && COUNTED_STATUSES.has(i.status)
  ).length;
}

/**
 * Where a new song by `guestId` goes, as a 0-based index among the pending items
 * (in queue order).
 *
 * 1. A singer with nothing pending joins the end of the current round: just before
 *    the first pending song whose singer has already appeared earlier in the pending
 *    list. The singer on stage counts as having had their turn this round.
 * 2. A singer with songs pending goes after their last pending song, once every
 *    other singer with pending songs has had one turn after it.
 * 3. Lock-in: never ahead of the first `lockIn` pending songs, which guests have
 *    already been shown in order (default comingSoonCount).
 *
 * The result is fully determined by queue order, so there are no ties to break.
 */
export function fairInsertionIndex(
  items: readonly Slot[],
  guestId: string,
  lockIn: number = PARTY_RULES.comingSoonCount
): number {
  const pending = items.filter(i => i.status === "pending");
  const onStage = items.find(i => i.status === "on-stage")?.guestId ?? null;
  const index = pending.some(i => i.guestId === guestId)
    ? slotAfterOwnRound(pending, guestId)
    : slotInCurrentRound(pending, onStage);
  return Math.max(index, Math.min(lockIn, pending.length));
}

function slotInCurrentRound(pending: readonly Slot[], onStage: string | null) {
  const seen = new Set<string>(onStage ? [onStage] : []);
  for (let i = 0; i < pending.length; i++) {
    if (seen.has(pending[i].guestId)) return i;
    seen.add(pending[i].guestId);
  }
  return pending.length;
}

function slotAfterOwnRound(pending: readonly Slot[], guestId: string) {
  let lastOwn = -1;
  pending.forEach((item, i) => {
    if (item.guestId === guestId) lastOwn = i;
  });
  const others = new Set(
    pending.filter(i => i.guestId !== guestId).map(i => i.guestId)
  ).size;
  let pos = lastOwn + 1;
  let skipped = 0;
  while (pos < pending.length && skipped < others) {
    if (pending[pos].guestId !== guestId) skipped++;
    pos++;
  }
  return pos;
}

export type EtaInput = {
  /** Seconds left of the song on stage (0 if none). */
  currentRemainingSec: number;
  /** True if the room is in the song phase, so a score phase still follows. */
  songOnStage: boolean;
  /** Durations of the pending songs, in queue order. */
  pendingDurationsSec: readonly number[];
  bumperMs: number;
  scoreMs: number;
};

/**
 * Seconds until the pending song at `index` (0-based) starts singing:
 * the rest of the current song and its score, then bumper + song + score for each
 * song ahead, then this song's own bumper.
 */
export function waitBeforeSec(input: EtaInput, index: number): number {
  const bumper = input.bumperMs / 1000;
  const score = input.scoreMs / 1000;
  let wait = input.currentRemainingSec + (input.songOnStage ? score : 0);
  for (const d of input.pendingDurationsSec.slice(0, index)) {
    wait += bumper + d + score;
  }
  return Math.round(wait + bumper);
}
