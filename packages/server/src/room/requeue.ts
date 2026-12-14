// requeue-song: the host puts a song from the party's history back in the queue,
// for the same singer, at its fair place or next. The stored track is used as it
// was, so a YouTube song works after the search cache has forgotten it.
import {
  ERROR_CODES,
  fail,
  ok,
  type Ack,
  type AddSongResult,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { pendingItems } from "./queue-ops.ts";
import { addTrack, moveSong, placement } from "./queue-commands.ts";

export function requeueSong(
  room: Room,
  historyId: string,
  next: boolean
): Ack<AddSongResult> {
  const row = room.deps.store.findHistory(historyId);
  if (!row) {
    return fail(ERROR_CODES.ITEM_NOT_FOUND, "That song isn't in the history");
  }
  if (!room.state.guests.has(row.guestId)) {
    return fail(
      ERROR_CODES.NOT_JOINED,
      `${row.singer.name} isn't at this party any more`
    );
  }
  const added = addTrack(room, row.guestId, row.track, true);
  if (!added.ok || !next) return added;
  const id = added.data.queueItemId;
  const first = pendingItems(room.state.queue)[0];
  if (first && first.id !== id) moveSong(room, id, first.id);
  return ok({ ...added.data, ...placement(room, id) });
}
