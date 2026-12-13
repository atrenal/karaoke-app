// Pure queue operations. The queue is ordered; an on-stage item, if any, is first.
import type { QueueItem } from "@karaoke/shared";

export function pendingItems(queue: readonly QueueItem[]): QueueItem[] {
  return queue.filter(i => i.status === "pending");
}

export function onStageItem(queue: readonly QueueItem[]): QueueItem | null {
  return queue.find(i => i.status === "on-stage") ?? null;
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
