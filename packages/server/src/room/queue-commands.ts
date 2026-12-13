// add-song, remove-song, move-song, and the ETAs phones see.
import {
  ERROR_CODES,
  fail,
  fairInsertionIndex,
  ok,
  positionAt,
  randomId,
  singerLoad,
  waitBeforeSec,
  type Ack,
  type AddSongResult,
  type QueueItem,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { insertPending, movePending, pendingItems } from "./queue-ops.ts";

/** Seconds left before the next pending song's bumper can start. */
function stageRemaining(room: Room): { sec: number; songOnStage: boolean } {
  const { phase, endsAt, clock } = room.state.phase;
  const now = room.now();
  const left = endsAt === null ? 0 : Math.max(0, (endsAt - now) / 1000);
  const item = room.current();
  if (phase === "song" && clock && item) {
    const duration = item.track.durationSec;
    return {
      sec: duration - positionAt(clock, now, duration),
      songOnStage: true,
    };
  }
  if (phase === "bumper" && item) {
    return { sec: left + item.track.durationSec, songOnStage: true };
  }
  return { sec: phase === "score" ? left : 0, songOnStage: false };
}

/** Stopped, or a song paused on stage: nothing moves, so any estimate would be wrong. */
function frozen(room: Room): boolean {
  const { phase, clock } = room.state.phase;
  return phase === "stopped" || (phase === "song" && clock?.rate === 0);
}

/**
 * Server ms estimate of when the pending song at `index` starts singing, or null
 * while the room is stopped or paused.
 */
export function etaAt(room: Room, index: number): number | null {
  if (frozen(room)) return null;
  const remaining = stageRemaining(room);
  const wait = waitBeforeSec(
    {
      currentRemainingSec: remaining.sec,
      songOnStage: remaining.songOnStage,
      pendingDurationsSec: pendingItems(room.state.queue).map(
        i => i.track.durationSec
      ),
      bumperMs: room.deps.bumperMs,
      scoreMs: room.deps.scoreMs,
    },
    index
  );
  return room.now() + wait * 1000;
}

/** Position and ETA for an item, whether it's pending or already in its bumper. */
function placement(room: Room, itemId: string) {
  const index = pendingItems(room.state.queue).findIndex(i => i.id === itemId);
  if (index >= 0) return { position: index + 1, etaAt: etaAt(room, index) };
  return { position: 1, etaAt: room.state.phase.endsAt ?? room.now() };
}

export function addSong(
  room: Room,
  guestId: string,
  trackId: string
): Ack<AddSongResult> {
  const guest = room.state.guests.get(guestId);
  if (!guest) return fail(ERROR_CODES.NOT_JOINED, "Join the party first");
  const track = room.deps.resolveTrack(trackId);
  if (!track)
    return fail(ERROR_CODES.TRACK_NOT_FOUND, "We couldn't find that song");
  const limit = room.deps.perSingerLimit;
  if (singerLoad(room.state.queue, guestId) >= limit) {
    return fail(
      ERROR_CODES.SONG_LIMIT_REACHED,
      `You already have ${limit} songs lined up. Add more after one plays!`
    );
  }
  const item: QueueItem = {
    id: `q_${randomId(12)}`,
    track,
    guestId,
    singer: {
      name: guest.name,
      avatarEmoji: guest.avatarEmoji,
      color: guest.color,
    },
    addedAt: room.now(),
    status: "pending",
  };
  const index = fairInsertionIndex(room.state.queue, guestId);
  room.saveQueue(insertPending(room.state.queue, item, index));
  if (room.state.phase.phase === "lobby") room.startNext();
  else room.changed();
  return ok({ queueItemId: item.id, ...placement(room, item.id) });
}

export function removeSong(
  room: Room,
  actor: { guestId: string | null; isHost: boolean },
  queueItemId: string
): Ack<null> {
  const item = room.state.queue.find(i => i.id === queueItemId);
  if (!item)
    return fail(
      ERROR_CODES.ITEM_NOT_FOUND,
      "That song is no longer in the queue"
    );
  if (item.status === "on-stage") {
    return fail(ERROR_CODES.ALREADY_ON_STAGE, "That song is already on stage");
  }
  if (!actor.isHost && item.guestId !== actor.guestId) {
    return fail(
      ERROR_CODES.NOT_YOUR_SONG,
      "You can only remove your own songs"
    );
  }
  room.saveQueue(room.state.queue.filter(i => i.id !== queueItemId));
  if (room.state.queue.length === 0 && room.state.phase.phase === "stopped") {
    room.startNext();
  } else {
    room.changed();
  }
  return ok(null);
}

/** Host reorder by id: before another pending song, or to the end (beforeId null). */
export function moveSong(
  room: Room,
  queueItemId: string,
  beforeId: string | null
): Ack<null> {
  const item = room.state.queue.find(i => i.id === queueItemId);
  if (item?.status === "on-stage") {
    return fail(ERROR_CODES.ALREADY_ON_STAGE, "That song is already on stage");
  }
  const moved = movePending(room.state.queue, queueItemId, beforeId);
  if (!moved)
    return fail(
      ERROR_CODES.ITEM_NOT_FOUND,
      "That song is no longer in the queue"
    );
  room.saveQueue(moved);
  room.changed();
  return ok(null);
}
