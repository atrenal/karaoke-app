// How a song leaves the stage: its history row, the score, and what comes next.
// Each finish is one transaction, so a stop or crash can't leave a finished song
// both in history and back in the queue.
import {
  completionFor,
  isPartyDjItem,
  positionAt,
  type HistoryStatus,
  type QueueItem,
  type Rating,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { noteFinished } from "./auto-dj.ts";
import { rateSong } from "./scoring.ts";
import { META_KEYS } from "./types.ts";

const UNSCORED: ReadonlySet<HistoryStatus> = new Set([
  "host-skipped",
  "failed",
]);

/** How much of the song on stage was sung, by the server clock. 0 before it starts. */
function completion(room: Room, item: QueueItem): number {
  const { phase, clock } = room.state.phase;
  if (phase !== "song" || !clock) return 0;
  const duration = item.track.durationSec;
  return completionFor(positionAt(clock, room.now(), duration), duration);
}

/**
 * Writes the history row, takes the item out of the queue, and bumps
 * scoresVersion: every history row changes what the history REST call returns.
 */
function record(
  room: Room,
  item: QueueItem,
  status: HistoryStatus,
  rating: Rating | null,
  cheers = 0
): void {
  const { store } = room.deps;
  room.state.scoresVersion += 1;
  store.saveMeta(META_KEYS.scoresVersion, String(room.state.scoresVersion));
  store.appendHistory({
    queueItemId: item.id,
    track: item.track,
    guestId: item.guestId,
    singer: item.singer,
    endedAt: room.now(),
    status,
    rating,
    cheers,
  });
  room.saveQueue(room.state.queue.filter(i => i.id !== item.id));
}

/** Removes the on-stage song and records it. Host skips and failures are not scored. */
export function finishCurrent(room: Room, status: HistoryStatus): void {
  const item = room.current();
  if (!item) return;
  const crowd = room.cheering.result(item.id);
  noteFinished(room, item, status);
  const rating =
    UNSCORED.has(status) || isPartyDjItem(item)
      ? null
      : rateSong(
          item.id,
          completion(room, item),
          crowd.points,
          status === "vote-skipped"
        );
  room.deps.store.atomic(() => {
    record(room, item, status, rating, crowd.taps);
    if (!rating) return room.startNext();
    room.scoredItem = item;
    room.state.lastScore = {
      queueItemId: item.id,
      guestId: item.guestId,
      title: item.track.title,
      rating,
    };
    room.deps.store.saveMeta(
      META_KEYS.lastScore,
      JSON.stringify(room.state.lastScore)
    );
    if (room.state.durations.scoreMs === 0) return room.startNext();
    room.setPhase({
      phase: "score",
      currentItemId: item.id,
      endsAt: room.now() + room.state.durations.scoreMs,
    });
  });
}

/** Host skip of the song waiting at the front while stopped. Stays stopped. */
export function dropFront(room: Room): boolean {
  const [first] = room.state.queue;
  if (!first) return false;
  room.deps.store.atomic(() => {
    record(room, first, "host-skipped", null);
    if (room.state.queue.length === 0) room.startNext();
    else room.changed();
  });
  return true;
}
