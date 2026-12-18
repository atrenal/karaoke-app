// Shout-outs: a guest's phrase for the singer goes out to every joined screen (the
// TV shows it) when both rate limits let it through: a small bucket per guest, and
// a minimum gap between any two shout-outs in the room.
import {
  SHOUT_OUT_RULES,
  takeToken,
  type ShoutOut,
  type ShoutOutEvent,
  type TokenBucket,
} from "@karaoke/shared";

const GUEST_LIMITS = {
  size: SHOUT_OUT_RULES.guestBucketSize,
  refillMs: SHOUT_OUT_RULES.guestRefillMs,
};

export class ShoutOuts {
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly listeners = new Set<(event: ShoutOutEvent) => void>();
  private lastAt = Number.NEGATIVE_INFINITY;
  private seq = 0;

  onShoutOut(listener: (event: ShoutOutEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A guest's shout-out at server time `now`. False when a rate limit dropped it. */
  send(guestId: string, shout: ShoutOut, now: number): boolean {
    if (now - this.lastAt < SHOUT_OUT_RULES.roomGapMs) return false;
    const bucket = this.buckets.get(guestId) ?? {
      tokens: GUEST_LIMITS.size,
      updatedAt: now,
    };
    const taken = takeToken(bucket, now, GUEST_LIMITS);
    this.buckets.set(guestId, taken.bucket);
    if (!taken.allowed) return false;
    this.lastAt = now;
    const event = { seq: ++this.seq, shout, guestId };
    for (const listener of this.listeners) listener(event);
    return true;
  }
}
