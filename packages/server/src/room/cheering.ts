// Cheering: per-guest rate limit, the crowd meter, the hype meter and its blasts,
// applause, and the cheer-tick stream. Taps count toward the score only while the
// song is playing, and never the singer's own; every tap of the song (and each
// soundboard sound) fills the hype meter the TV shows, and every batch shows as
// bursts on the TV.
import {
  APPLAUSE_IDLE,
  CHEER_RULES,
  applauseStep,
  averageMeter,
  batchTotal,
  cheerPoints,
  fullBucket,
  meterStep,
  takeCheerToken,
  type ApplauseState,
  type CheerBatch,
  type CheerBurst,
  type CheerTick,
  type TokenBucket,
} from "@karaoke/shared";
import type { Clock } from "./types.ts";

/** What the meter needs to know about the stage right now. */
export type Stage = {
  /** The song on stage while the song phase is on, else null. */
  itemId: string | null;
  singerId: string | null;
  playing: boolean;
};

export type CheeringOptions = {
  clock: Clock;
  stage(): Stage;
  emit(tick: CheerTick): void;
};

/** Below this the meter reads as empty and the ticker stops. */
const QUIET = 0.005;
export const TICK_MS = Math.ceil(1000 / CHEER_RULES.maxBurstsPerSec);

export class Cheering {
  private readonly options: CheeringOptions;
  private readonly buckets = new Map<string, TokenBucket>();
  private bursts: CheerBurst[] = [];
  private seq = 0;
  private timer: unknown = null;
  private level = 0;
  private levelAt = 0;
  private applause: ApplauseState = { ...APPLAUSE_IDLE };
  private samples: { level: number; durationMs: number }[] = [];
  private sampledAt: number | null = null;
  private itemId: string | null = null;
  private readonly cheerers = new Set<string>();
  private taps = 0;
  /** The hype meter the TV shows; empties on each blast. */
  private hype = 0;
  private blasts = 0;

  constructor(options: CheeringOptions) {
    this.options = options;
    this.levelAt = options.clock.now();
  }

  /** A new song: the meter, its samples and its cheerers start from zero. */
  startSong(itemId: string): void {
    const now = this.options.clock.now();
    this.itemId = itemId;
    this.level = 0;
    this.levelAt = now;
    this.applause = { ...APPLAUSE_IDLE };
    this.samples = [];
    this.sampledAt = null;
    this.cheerers.clear();
    this.taps = 0;
    this.hype = 0;
    this.blasts = 0;
  }

  /** Crowd points and counted taps for the song that is ending. */
  result(itemId: string): { points: number; taps: number } {
    if (itemId !== this.itemId) return { points: 0, taps: 0 };
    this.advance(this.options.clock.now());
    return {
      points: cheerPoints(this.cheerers.size, averageMeter(this.samples)),
      taps: this.taps,
    };
  }

  /** A phone's batch. False when the guest's rate limit dropped it. */
  receive(guestId: string, batch: CheerBatch): boolean {
    const now = this.options.clock.now();
    const taken = takeCheerToken(
      this.buckets.get(guestId) ?? fullBucket(now),
      now
    );
    this.buckets.set(guestId, taken.bucket);
    if (!taken.allowed) return false;
    for (const [emoji, count] of Object.entries(batch.counts)) {
      if (count) this.bursts.push({ emoji, count, guestId } as CheerBurst);
    }
    const stage = this.counting();
    this.advance(now);
    this.addHype(batchTotal(batch.counts));
    if (stage && guestId !== stage.singerId) {
      const taps = batchTotal(batch.counts);
      this.level = meterStep(this.level, 0, taps);
      this.cheerers.add(guestId);
      this.taps += taps;
    }
    this.schedule();
    return true;
  }

  /** A soundboard sound fills the hype meter like hypeTapsPerSound taps. */
  soundPlayed(): void {
    this.advance(this.options.clock.now());
    this.addHype(CHEER_RULES.hypeTapsPerSound);
    this.schedule();
  }

  /** Fills the hype meter during the song on stage; a full meter blasts and empties. */
  private addHype(taps: number): void {
    const stage = this.options.stage();
    if (stage.itemId === null || stage.itemId !== this.itemId) return;
    const raw = this.hype + Math.max(0, taps) * CHEER_RULES.hypeFillPerTap;
    if (raw < CHEER_RULES.hypeBlastLevel) {
      this.hype = raw;
      return;
    }
    // One blast per batch; taps past a full meter carry over to the next one.
    this.blasts += 1;
    this.hype = Math.min(Math.max(0, raw - 1), CHEER_RULES.hypeBlastLevel / 2);
  }

  /** The stage, when taps count toward it now. */
  private counting(): Stage | null {
    const stage = this.options.stage();
    const counts =
      stage.playing && stage.itemId !== null && stage.itemId === this.itemId;
    return counts ? stage : null;
  }

  /** Decays the meter to `now`, sampling it for the average while playing. */
  private advance(now: number): void {
    if (this.counting()) {
      if (this.sampledAt !== null && now > this.sampledAt) {
        this.samples.push({
          level: this.level,
          durationMs: now - this.sampledAt,
        });
      }
      this.sampledAt = now;
    } else {
      this.sampledAt = null;
    }
    this.level = meterStep(this.level, now - this.levelAt, 0);
    this.hype = meterStep(this.hype, now - this.levelAt, 0);
    this.levelAt = now;
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = this.options.clock.setTimeout(() => this.tick(), TICK_MS);
  }

  /** Sends what happened since the last tick; keeps ticking while anything moves. */
  private tick(): void {
    this.timer = null;
    const now = this.options.clock.now();
    this.advance(now);
    if (this.level < QUIET) this.level = 0;
    if (this.hype < QUIET) this.hype = 0;
    this.applause = applauseStep(this.applause, this.level, now);
    const stage = this.options.stage();
    this.options.emit({
      seq: ++this.seq,
      queueItemId: stage.itemId,
      bursts: this.bursts,
      meter: this.hype,
      applause: this.applause.on,
      blasts: stage.itemId === this.itemId ? this.blasts : 0,
    });
    this.bursts = [];
    const moving = this.level > 0 || this.hype > 0 || this.applause.on;
    if (moving) this.schedule();
  }

  dispose(): void {
    if (this.timer !== null) this.options.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
