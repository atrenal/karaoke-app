// Song approval: while the host requires it, guests' songs wait as requests until
// the host approves them. Rejecting a request is remove-song.
import {
  ERROR_CODES,
  fail,
  fairInsertionIndex,
  ok,
  type Ack,
  type QueueItem,
} from "@karaoke/shared";
import { makeWayForGuests } from "./auto-dj.ts";
import { autoplayResume, holdForHost } from "./autoplay.ts";
import type { Room } from "./core.ts";
import { insertPending } from "./queue-ops.ts";
import { META_KEYS } from "./types.ts";

export function saveRequests(room: Room, requests: QueueItem[]): void {
  room.state.requests = requests;
  room.deps.store.saveMeta(META_KEYS.requests, JSON.stringify(requests));
}

/** Puts a song in the queue by fair rotation, starting it if the room is idle. */
export function enqueue(room: Room, item: QueueItem): void {
  const index = fairInsertionIndex(room.state.queue, item.guestId);
  room.saveQueue(insertPending(room.state.queue, item, index));
  room.deps.onQueued?.(item.track);
}

/**
 * After songs join the queue: an idle room starts the first one, and so does one
 * playing a Party DJ song, which gives way. A stopped one drops the host's hold
 * and, with autoplay on, starts once a main TV is there.
 */
export function queued(room: Room): void {
  const { phase } = room.state.phase;
  if (makeWayForGuests(room) || phase === "lobby") return room.startNext();
  if (phase === "stopped") holdForHost(room, false);
  if (!autoplayResume(room)) room.changed();
}

/** Host only. Turning approval off queues every waiting request, oldest first. */
export function setApproval(room: Room, required: boolean): Ack<null> {
  room.state.approvalRequired = required;
  room.deps.store.saveMeta(META_KEYS.approvalRequired, String(required));
  const waiting = required ? [] : room.state.requests;
  if (waiting.length > 0) {
    for (const item of waiting) enqueue(room, item);
    saveRequests(room, []);
    queued(room);
  } else {
    room.changed();
  }
  return ok(null);
}

/** Host only. The request joins the queue as if it had just been added. */
export function approveSong(room: Room, queueItemId: string): Ack<null> {
  const item = room.state.requests.find(r => r.id === queueItemId);
  if (!item) {
    return fail(
      ERROR_CODES.ITEM_NOT_FOUND,
      "That request was already handled or removed"
    );
  }
  saveRequests(
    room,
    room.state.requests.filter(r => r.id !== queueItemId)
  );
  enqueue(room, item);
  queued(room);
  return ok(null);
}

/** Removes a request, by its owner or the host. Null when the id isn't a request. */
export function removeRequest(
  room: Room,
  actor: { guestId: string | null; isHost: boolean },
  queueItemId: string
): Ack<null> | null {
  const item = room.state.requests.find(r => r.id === queueItemId);
  if (!item) return null;
  if (!actor.isHost && item.guestId !== actor.guestId) {
    return fail(
      ERROR_CODES.NOT_YOUR_SONG,
      "You can only remove your own songs"
    );
  }
  saveRequests(
    room,
    room.state.requests.filter(r => r.id !== queueItemId)
  );
  room.changed();
  return ok(null);
}
