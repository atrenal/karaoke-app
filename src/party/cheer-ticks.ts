// The cheer-tick stream: parsed, in order (older ticks are dropped), and handed to
// whoever listens (the TV's crowd layer).
import { CheerTickSchema, type CheerTick } from "@karaoke/shared";

export class CheerTicks {
  private lastSeq = 0;
  private readonly listeners = new Set<(tick: CheerTick) => void>();

  receive(raw: unknown): void {
    const parsed = CheerTickSchema.safeParse(raw);
    if (!parsed.success || parsed.data.seq <= this.lastSeq) return;
    this.lastSeq = parsed.data.seq;
    for (const listener of this.listeners) listener(parsed.data);
  }

  reset(): void {
    this.lastSeq = 0;
  }

  subscribe = (listener: (tick: CheerTick) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
