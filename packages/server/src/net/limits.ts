// Small in-memory limiters for the gateway and host auth. Times are passed in, so
// tests drive them with a fake clock.

/** Counts events per key in a sliding window. */
export class SlidingWindow {
  private readonly windowMs: number;
  private events: { key: string; at: number }[] = [];

  constructor(windowMs: number) {
    this.windowMs = windowMs;
  }

  private prune(now: number): void {
    this.events = this.events.filter(e => now - e.at < this.windowMs);
  }

  add(key: string, now: number): void {
    this.prune(now);
    this.events.push({ key, at: now });
  }

  /** Events for `key` in the window, or for every key when `key` is omitted. */
  count(now: number, key?: string): number {
    this.prune(now);
    return key === undefined
      ? this.events.length
      : this.events.filter(e => e.key === key).length;
  }
}
