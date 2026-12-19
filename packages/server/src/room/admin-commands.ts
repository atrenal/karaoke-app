// Host commands about people and the TVs' banner: last call, announcements and
// removing a guest. Removing screens and hosts needs the sockets, so it lives in
// net/admin-handlers.ts and calls in here for the room's part.
import {
  ANNOUNCEMENT_RULES,
  ERROR_CODES,
  fail,
  ok,
  type Ack,
} from "@karaoke/shared";
import { saveRequests } from "./approval.ts";
import type { Room } from "./core.ts";
import { META_KEYS } from "./types.ts";

/** Last call. Stored, so a restart keeps it. Hosts can still add songs. */
export function setQueueLocked(room: Room, locked: boolean): Ack<null> {
  room.state.queueLocked = locked;
  room.deps.store.saveMeta(META_KEYS.queueLocked, String(locked));
  room.changed();
  return ok(null);
}

export const QUEUE_LOCKED = fail(
  ERROR_CODES.QUEUE_LOCKED,
  "The host has closed the queue for now"
);

/** The timer that takes each room's announcement down. Memory only. */
const takeDown = new WeakMap<Room, unknown>();

/** Shows text on every TV for ANNOUNCEMENT_RULES.showMs. Empty text takes it down. */
export function announce(room: Room, text: string): Ack<null> {
  const { clock } = room.deps;
  const timer = takeDown.get(room);
  if (timer !== undefined) clock.clearTimeout(timer);
  takeDown.delete(room);
  if (text === "") {
    room.state.announcement = null;
  } else {
    const until = room.now() + ANNOUNCEMENT_RULES.showMs;
    room.state.announcement = { text, until };
    const handle = clock.setTimeout(() => {
      takeDown.delete(room);
      room.state.announcement = null;
      room.changed();
    }, ANNOUNCEMENT_RULES.showMs);
    takeDown.set(room, handle);
  }
  room.changed();
  return ok(null);
}

/**
 * The room's part of kick-guest: their waiting songs and requests go and the guest
 * is retired (history keeps them; their token no longer resumes). A song of theirs
 * already on stage plays on. The caller unjoins their phones.
 */
export function removeGuest(room: Room, guestId: string): Ack<null> {
  const { state, deps } = room;
  if (!state.guests.has(guestId)) {
    return fail(ERROR_CODES.UNKNOWN_GUEST, "That guest has already left");
  }
  const keep = state.queue.filter(
    i => i.guestId !== guestId || i.status === "on-stage"
  );
  if (keep.length !== state.queue.length) room.saveQueue(keep);
  const requests = state.requests.filter(r => r.guestId !== guestId);
  if (requests.length !== state.requests.length) saveRequests(room, requests);
  deps.store.retireGuests(room.now(), guestId);
  state.guests.delete(guestId);
  room.presence.delete(guestId);
  room.votes.voters.delete(guestId);
  if (state.queue.length === 0 && state.phase.phase === "stopped") {
    room.startNext();
  } else {
    room.changed();
  }
  return ok(null);
}
