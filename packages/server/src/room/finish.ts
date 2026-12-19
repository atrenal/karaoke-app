// How a song leaves the stage: its history row, the score, and what comes next.
// Each finish is one transaction, so a stop or crash can't leave a finished song
// both in history and back in the queue.
import {
  crowdBaselineStep,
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

/** How long the song on stage has been sung, in ms by the server clock. */
function sungMs(room: Room, item: QueueItem): number {
  const { phase, clock } = room.state.phase;
  if (phase !== "song" || !clock) return 0;
  return 1000 * positionAt(clock, room.now(), item.track.durationSec);
}

/** Scores the song against the party's baseline, then moves the baseline. */
function rate(room: Room, item: QueueItem, reaction: number, status: string) {
  const { state, deps } = room;
  const rating = rateSong(
    item.id,
    reaction,
    state.crowd,
    status === "vote-skipped"
  );
  state.crowd = crowdBaselineStep(state.crowd, reaction);
  deps.store.saveMeta(META_KEYS.crowdBaseline, JSON.stringify(state.crowd));
  return rating;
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
  const crowd = room.cheering.result(item.id, sungMs(room, item));
  noteFinished(room, item, status);
  const scored = !UNSCORED.has(status) && !isPartyDjItem(item);
  room.deps.store.atomic(() => {
    const rating = scored ? rate(room, item, crowd.reaction, status) : null;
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
