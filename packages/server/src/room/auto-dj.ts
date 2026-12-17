// The Party DJ: when the queue runs out after a song, the server plays a song like
// it (deps.findRelated, catalog/related.ts) so the TV never goes quiet. Its songs
// are sung by PARTY_DJ, not a guest, aren't scored, and give way the moment a guest
// adds a song. It plays only with a main TV to show it, never through the host's
// Stop, and gives up after a few of its picks fail in a row. On by default.
import {
  PARTY_DJ,
  isPartyDjItem,
  ok,
  randomId,
  type Ack,
  type HistoryStatus,
  type QueueItem,
  type Track,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { META_KEYS } from "./types.ts";

/** Songs remembered so the DJ doesn't repeat them. */
export const DJ_MEMORY = 50;
/** The DJ stops after this many of its picks fail one after another. */
export const DJ_MAX_FAILURES = 3;

/** What the DJ remembers. Memory only: a restart starts it fresh. */
export class DjMemory {
  /** The party's recent songs, newest last. */
  played: Track[] = [];
  /** The song that just ended: the next pick is like it. */
  seed: Track | null = null;
  /** The DJ's own picks that failed in a row. */
  failures = 0;
  /** Bumped per pick, so a slow search can't add a song after a newer one. */
  attempt = 0;

  reset(): void {
    this.played = [];
    this.seed = null;
    this.failures = 0;
    this.attempt += 1;
  }
}

/** Called as any song leaves the stage (finish.ts). */
export function noteFinished(
  room: Room,
  item: QueueItem,
  status: HistoryStatus
): void {
  const { dj } = room;
  dj.played = [...dj.played, item.track].slice(-DJ_MEMORY);
  dj.seed = item.track;
  if (status !== "failed") dj.failures = 0;
  else if (isPartyDjItem(item)) dj.failures += 1;
}

/** Nothing is playing or waiting, and the DJ is allowed to fill the gap. */
function canPlay(room: Room): boolean {
  const { state } = room;
  return (
    state.autoDj &&
    !state.heldByHost &&
    state.phase.phase === "lobby" &&
    state.queue.length === 0 &&
    room.tv.main !== null &&
    room.dj.failures < DJ_MAX_FAILURES
  );
}

function djItem(room: Room, track: Track): QueueItem {
  return {
    id: `q_${randomId(12)}`,
    track,
    guestId: PARTY_DJ.guestId,
    singer: { ...PARTY_DJ.singer },
    addedAt: room.now(),
    status: "pending",
  };
}

/**
 * The room just went back to the lobby: look for a song like the last one and
 * start it, unless something else started (or the host stepped in) meanwhile.
 * Resolves once the search is done; nobody needs to wait for it.
 */
export async function playRelated(room: Room): Promise<void> {
  const { dj } = room;
  const find = room.deps.findRelated;
  if (!find || !dj.seed || !canPlay(room)) return;
  const attempt = ++dj.attempt;
  let track: Track | null;
  try {
    track = await find(dj.seed, dj.played);
  } catch (error) {
    room.deps.log?.(`[dj] ${(error as Error).message}`);
    return;
  }
  if (!track || attempt !== dj.attempt || !canPlay(room)) return;
  room.deps.log?.(`[dj] Playing ${track.artist} - ${track.title}`);
  room.deps.store.atomic(() => {
    room.saveQueue([djItem(room, track)]);
    room.startNext();
  });
}

/**
 * A guest's song joined the queue: the DJ's songs leave it, unplayed and
 * unrecorded. True if one was on stage, so the caller starts the guest's song now.
 */
export function makeWayForGuests(room: Room): boolean {
  const { queue } = room.state;
  const guests = queue.filter(i => !isPartyDjItem(i));
  if (guests.length === 0 || guests.length === queue.length) return false;
  const onStage = room.current();
  room.saveQueue(guests);
  return onStage !== null && isPartyDjItem(onStage);
}

/** Host only. Turning it on in a quiet room plays a song like the last one. */
export function setAutoDj(room: Room, on: boolean): Ack<null> {
  room.state.autoDj = on;
  room.deps.store.saveMeta(META_KEYS.autoDj, String(on));
  if (on) room.dj.failures = 0;
  else room.dj.attempt += 1;
  room.changed();
  if (on) void playRelated(room);
  return ok(null);
}
