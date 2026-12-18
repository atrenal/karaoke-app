// The soundboard: a guest's sound goes out to every joined screen (only the main TV
// plays it) when the host has it on and both rate limits let it through: a small
// bucket per guest, and a minimum gap between any two sounds in the room.
import {
  SOUNDBOARD_RULES,
  ok,
  takeToken,
  type Ack,
  type Sound,
  type SoundEvent,
  type TokenBucket,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { META_KEYS, type Clock } from "./types.ts";

const GUEST_LIMITS = {
  size: SOUNDBOARD_RULES.guestBucketSize,
  refillMs: SOUNDBOARD_RULES.guestRefillMs,
};

export class Soundboard {
  private readonly clock: Clock;
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly listeners = new Set<(event: SoundEvent) => void>();
  private lastAt = Number.NEGATIVE_INFINITY;
  private seq = 0;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  onSound(listener: (event: SoundEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A guest's sound. False when a rate limit dropped it. */
  play(guestId: string, sound: Sound): boolean {
    const now = this.clock.now();
    if (now - this.lastAt < SOUNDBOARD_RULES.roomGapMs) return false;
    const bucket = this.buckets.get(guestId) ?? {
      tokens: GUEST_LIMITS.size,
      updatedAt: now,
    };
    const taken = takeToken(bucket, now, GUEST_LIMITS);
    this.buckets.set(guestId, taken.bucket);
    if (!taken.allowed) return false;
    this.lastAt = now;
    const event = { seq: ++this.seq, sound, guestId };
    for (const listener of this.listeners) listener(event);
    return true;
  }

  dispose(): void {
    this.listeners.clear();
  }
}

/** Host only. Guests browse the song catalog; remembered, on by default. */
export function setSongCatalog(room: Room, on: boolean): Ack<null> {
  room.state.songCatalog = on;
  room.deps.store.saveMeta(META_KEYS.songCatalog, String(on));
  room.changed();
  return ok(null);
}

/** Host only. Remembered for the room; off by default. */
export function setSoundboard(room: Room, enabled: boolean): Ack<null> {
  room.state.soundboard = enabled;
  room.deps.store.saveMeta(META_KEYS.soundboard, String(enabled));
  room.changed();
  return ok(null);
}
