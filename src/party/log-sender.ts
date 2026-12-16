// Sends a screen's errors to the server (POST /api/logs), gently: the same message
// goes once per window, at most a few a minute, and what was held back is summed
// up in one "…and N more" line. A render loop that throws every frame becomes a
// handful of reports, not a fetch storm from every screen.
import { LOG_REPORT, type LogLevel, type Screen } from "@karaoke/shared";

const MINUTE_MS = 60_000;
/** Messages remembered for the repeat check. */
const REMEMBERED = 100;

export type LogSenderEnv = {
  fetch: typeof fetch;
  now(): number;
  later(ms: number, fn: () => void): void;
};

export class LogSender {
  private readonly env: LogSenderEnv;
  private readonly screen: Screen;
  private readonly lastSent = new Map<string, number>();
  private since = -Infinity;
  private count = 0;
  private held = 0;
  private flushing = false;

  constructor(screen: Screen, env: LogSenderEnv) {
    this.screen = screen;
    this.env = env;
  }

  send(level: LogLevel, message: string): void {
    if (level === "info") return;
    const now = this.env.now();
    this.roll(now);
    const last = this.lastSent.get(message);
    const repeat = last !== undefined && now - last < LOG_REPORT.repeatWindowMs;
    if (repeat || this.count >= LOG_REPORT.screenPostsPerMinute) {
      this.hold(now);
      return;
    }
    this.remember(message, now);
    this.post(level, message);
  }

  /** A new minute: start counting again, and own up to what the last one held. */
  private roll(now: number): void {
    if (now - this.since < MINUTE_MS) return;
    const held = this.held;
    this.since = now;
    this.count = 0;
    this.held = 0;
    if (held)
      this.post("warn", `…and ${held} more reports held back on this screen`);
  }

  private hold(now: number): void {
    this.held += 1;
    if (this.flushing) return;
    this.flushing = true;
    this.env.later(this.since + MINUTE_MS - now, () => {
      this.flushing = false;
      this.roll(this.env.now());
    });
  }

  private remember(message: string, now: number): void {
    this.lastSent.delete(message);
    this.lastSent.set(message, now);
    if (this.lastSent.size > REMEMBERED) {
      this.lastSent.delete(this.lastSent.keys().next().value!);
    }
  }

  /** A failed report is dropped, never logged (no loops). */
  private post(level: LogLevel, message: string): void {
    this.count += 1;
    try {
      this.env
        .fetch(LOG_REPORT.path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ screen: this.screen, level, message }),
          keepalive: true,
        })
        .catch(() => undefined);
    } catch {
      // No fetch (or it threw at once): the line stays on this device.
    }
  }
}
