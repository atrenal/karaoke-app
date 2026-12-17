import { MOCK_TRACKS } from "../../packages/server/src/catalog/mock.ts";
import { Room } from "../../packages/server/src/room/core.ts";
import { joinGuest } from "../../packages/server/src/room/guests.ts";
import type {
  Clock,
  FindRelated,
} from "../../packages/server/src/room/types.ts";
import { resolveMockTrack } from "../../packages/server/src/catalog/mock.ts";
import { openDb, type Db } from "../../packages/server/src/store/db.ts";
import {
  createRoomStore,
  loadRoom,
} from "../../packages/server/src/store/repo.ts";

type Timer = { id: number; at: number; fn: () => void };

/** Deterministic clock: timers fire only when the test advances time. */
export class FakeClock implements Clock {
  t = 1_000_000;
  private timers: Timer[] = [];
  private seq = 0;

  now = () => this.t;

  setTimeout = (fn: () => void, ms: number) => {
    const timer = { id: ++this.seq, at: this.t + ms, fn };
    this.timers.push(timer);
    return timer.id;
  };

  clearTimeout = (handle: unknown) => {
    this.timers = this.timers.filter(t => t.id !== handle);
  };

  pending(): number {
    return this.timers.length;
  }

  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const due = this.timers
        .filter(t => t.at <= end)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.timers = this.timers.filter(t => t !== due);
      this.t = Math.max(this.t, due.at);
      due.fn();
    }
    this.t = end;
  }
}

export const SHORT = MOCK_TRACKS.find(t => t.durationSec === 30)!;
export const LONG = MOCK_TRACKS.find(t => t.durationSec > 200)!;
export const VIDEO_YT = {
  ...LONG,
  id: "youtube:abc123",
  source: "youtube" as const,
  sourceId: "abc123",
  durationSec: 100,
};

/** A second YouTube song, for the next-song prefetch. */
export const VIDEO_YT2 = {
  ...VIDEO_YT,
  id: "youtube:def456",
  sourceId: "def456",
  title: "Second Video",
};

export type RoomOptions = {
  db?: Db;
  clock?: FakeClock;
  perSingerLimit?: number;
  /** Shortest bumper once the video is ready; the full bumper unless a test sets it. */
  bumperMinMs?: number;
  findRelated?: FindRelated;
};

export function makeRoom(options: RoomOptions = {}) {
  const db = options.db ?? openDb(":memory:");
  const clock = options.clock ?? new FakeClock();
  const room = new Room(
    {
      clock,
      store: createRoomStore(db),
      resolveTrack: id =>
        [VIDEO_YT, VIDEO_YT2].find(t => t.id === id) ?? resolveMockTrack(id),
      findRelated: options.findRelated,
      perSingerLimit: options.perSingerLimit ?? 3,
      bumperMs: 15_000,
      scoreMs: 15_000,
      graceMs: 30_000,
      bumperMinMs: options.bumperMinMs ?? 15_000,
    },
    loadRoom(db)
  );
  return { db, clock, room };
}

export function guest(room: Room, name: string): string {
  const result = joinGuest(room, { name });
  if (!result.ok) throw new Error(result.message);
  return result.data.guest.id;
}
