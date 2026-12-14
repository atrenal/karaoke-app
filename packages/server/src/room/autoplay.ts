// Autoplay: songs never wait for the host. A room that comes back stopped after a
// restart plays on once a main TV is there to show it, and a song added while
// stopped starts at once (approval.ts, queued). Only the host's own Stop holds the
// party, until a song is added or the host presses play. On by default.
import { ok, type Ack } from "@karaoke/shared";
import type { Room } from "./core.ts";
import { pendingItems } from "./queue-ops.ts";
import { META_KEYS } from "./types.ts";

/** Starts the next song if autoplay should; true if it did. */
export function autoplayResume(room: Room): boolean {
  const { state } = room;
  if (
    !state.autoplay ||
    state.phase.phase !== "stopped" ||
    room.heldByHost ||
    room.tv.main === null ||
    pendingItems(state.queue).length === 0
  ) {
    return false;
  }
  room.startNext();
  return true;
}

/** Host only. Turning it on resumes a room that is waiting only for the host. */
export function setAutoplay(room: Room, on: boolean): Ack<null> {
  room.state.autoplay = on;
  room.deps.store.saveMeta(META_KEYS.autoplay, String(on));
  if (!autoplayResume(room)) room.changed();
  return ok(null);
}
