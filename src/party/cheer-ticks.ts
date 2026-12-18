// Streams outside the snapshot (cheer ticks, soundboard sounds, shout-outs): parsed, in order
// (older events are dropped), and handed to whoever listens on the TV.
import {
  CheerTickSchema,
  ShoutOutEventSchema,
  SoundEventSchema,
  type CheerTick,
  type ShoutOutEvent,
  type SoundEvent,
} from "@karaoke/shared";

type Parser<T> = {
  safeParse(raw: unknown): { success: true; data: T } | { success: false };
};

export class SeqStream<T extends { seq: number }> {
  private lastSeq = 0;
  private readonly listeners = new Set<(event: T) => void>();
  private readonly schema: Parser<T>;

  constructor(schema: Parser<T>) {
    this.schema = schema;
  }

  receive(raw: unknown): void {
    const parsed = this.schema.safeParse(raw);
    if (!parsed.success || parsed.data.seq <= this.lastSeq) return;
    this.lastSeq = parsed.data.seq;
    for (const listener of this.listeners) listener(parsed.data);
  }

  /** A restarted server counts from 1 again. */
  reset(): void {
    this.lastSeq = 0;
  }

  subscribe = (listener: (event: T) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export class CheerTicks extends SeqStream<CheerTick> {
  constructor() {
    super(CheerTickSchema);
  }
}

export class SoundEvents extends SeqStream<SoundEvent> {
  constructor() {
    super(SoundEventSchema);
  }
}

export class ShoutOutEvents extends SeqStream<ShoutOutEvent> {
  constructor() {
    super(ShoutOutEventSchema);
  }
}
