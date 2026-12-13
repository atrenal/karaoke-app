// Pure queue operations. The queue is ordered; an on-stage item, if any, is first.
import type { QueueItem } from "@karaoke/shared";

export function pendingItems(queue: readonly QueueItem[]): QueueItem[] {
  return queue.filter(i => i.status === "pending");
}

export function onStageItem(queue: readonly QueueItem[]): QueueItem | null {
  return queue.find(i => i.status === "on-stage") ?? null;
}

/**
 * Index among pending items where a new song by `guestId` goes (fair round-robin,
 * ported from server/fair-rotation.js), never ahead of the first `lockIn` pending
 * songs, which guests have already been shown in order.
 */
export function fairPendingIndex(
  queue: readonly QueueItem[],
  guestId: string,
  lockIn: number
): number {
  const pending = pendingItems(queue);
  const singerOnStage = onStageItem(queue)?.guestId ?? null;
  const hasPending = pending.some(i => i.guestId === guestId);
  const index = hasPending
    ? slotAfterOwnRound(pending, guestId)
    : slotInFirstRound(pending, singerOnStage);
  return Math.max(index, Math.min(lockIn, pending.length));
}

/** A singer with nothing pending joins the end of round one (the singer on stage has had theirs). */
function slotInFirstRound(
  pending: readonly QueueItem[],
  singerOnStage: string | null
): number {
  const seen = new Set<string>(singerOnStage ? [singerOnStage] : []);
  for (let i = 0; i < pending.length; i++) {
    if (seen.has(pending[i].guestId)) return i;
    seen.add(pending[i].guestId);
  }
  return pending.length;
}

/** After the singer's last pending song, let every other singer have one turn. */
function slotAfterOwnRound(
  pending: readonly QueueItem[],
  guestId: string
): number {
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

/** Inserts at a pending index, keeping the on-stage item first. */
export function insertPending(
  queue: readonly QueueItem[],
  item: QueueItem,
  pendingIndex: number
): QueueItem[] {
  const stage = onStageItem(queue);
  const pending = pendingItems(queue);
  pending.splice(pendingIndex, 0, item);
  return stage ? [stage, ...pending] : pending;
}

/**
 * Moves a pending item before another pending item, or to the end when beforeId is
 * null. Returns null if either id isn't a pending item.
 */
export function movePending(
  queue: readonly QueueItem[],
  itemId: string,
  beforeId: string | null
): QueueItem[] | null {
  const pending = pendingItems(queue);
  const from = pending.findIndex(i => i.id === itemId);
  if (from < 0 || beforeId === itemId) return null;
  const [item] = pending.splice(from, 1);
  const to =
    beforeId === null
      ? pending.length
      : pending.findIndex(i => i.id === beforeId);
  if (to < 0) return null;
  pending.splice(to, 0, item);
  const stage = onStageItem(queue);
  return stage ? [stage, ...pending] : pending;
}
