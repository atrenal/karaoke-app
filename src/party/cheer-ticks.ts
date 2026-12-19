// Streams outside the snapshot (cheer ticks, soundboard sounds, shout-outs,
// identify-tv): parsed, in order (older events are dropped), and handed to whoever
// listens on the TV.
import {
  IdentifyEventSchema,
  CheerTickSchema,
  ShoutOutEventSchema,
  SoundEventSchema,
  type CheerTick,
  type IdentifyEvent,
  type ShoutOutEvent,
  type SoundEvent,
} from "@karaoke/shared";

type Parser<T> = {
  safeParse(raw: unknown): { success: true; data: T } | { success: false };
};

/** Parsed events to whoever listens; anything that doesn't parse is dropped. */
export class EventStream<T> {
  private readonly listeners = new Set<(event: T) => void>();
  protected readonly schema: Parser<T>;

  constructor(schema: Parser<T>) {
    this.schema = schema;
  }

  receive(raw: unknown): void {
    const parsed = this.schema.safeParse(raw);
    if (parsed.success) this.emit(parsed.data);
  }

  protected emit(event: T): void {
    for (const listener of this.listeners) listener(event);
  }

  subscribe = (listener: (event: T) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

/** identify-tv: this TV's number, to show large for a moment. */
export class IdentifyEvents extends EventStream<IdentifyEvent> {
  constructor() {
    super(IdentifyEventSchema);
  }
}

/** A stream with sequence numbers: older events are dropped. */
export class SeqStream<T extends { seq: number }> extends EventStream<T> {
  private lastSeq = 0;

  override receive(raw: unknown): void {
    const parsed = this.schema.safeParse(raw);
    if (!parsed.success || parsed.data.seq <= this.lastSeq) return;
    this.lastSeq = parsed.data.seq;
    this.emit(parsed.data);
  }

  /** A restarted server counts from 1 again. */
  reset(): void {
    this.lastSeq = 0;
  }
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
