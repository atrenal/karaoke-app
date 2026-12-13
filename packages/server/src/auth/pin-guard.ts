// Wrong-PIN limits. Per client address, an escalating lockout kept in SQLite: every
// pinFailuresPerLockout-th wrong PIN locks the address out, for twice as long each
// time, up to pinLockoutMaxMs. Across all clients, a sliding window in memory. Only
// one PIN check per address runs at a time, so a burst of parallel guesses can't
// all be checked before the first failure is counted.
import { PARTY_RULES } from "@karaoke/shared";
import { SlidingWindow } from "../net/limits.ts";
import type { Db } from "../store/db.ts";

type Row = { failures: number; last_failure_at: number; locked_until: number };

/** Lockout after `failures` wrong PINs in a row: 0 unless it's a multiple of the step. */
export function lockoutMsAfter(failures: number): number {
  const step = PARTY_RULES.pinFailuresPerLockout;
  if (failures <= 0 || failures % step !== 0) return 0;
  const doublings = failures / step - 1;
  return Math.min(
    PARTY_RULES.pinLockoutMaxMs,
    PARTY_RULES.pinLockoutBaseMs * 2 ** Math.min(doublings, 30)
  );
}

export type PinCheck =
  | { allowed: true; done(correct: boolean, now: number): void }
  | { allowed: false; retryAfterMs: number };

export class PinGuard {
  private readonly db: Db;
  private readonly total = new SlidingWindow(PARTY_RULES.pinFailureWindowMs);
  private readonly inFlight = new Set<string>();

  constructor(db: Db) {
    this.db = db;
  }

  private row(client: string, now: number): Row | null {
    const row = this.db
      .prepare(
        "SELECT failures, last_failure_at, locked_until FROM pin_failures WHERE client = ?"
      )
      .get(client) as Row | undefined;
    if (!row) return null;
    if (now - row.last_failure_at >= PARTY_RULES.pinFailureResetMs) {
      this.clear(client);
      return null;
    }
    return row;
  }

  private clear(client: string): void {
    this.db.prepare("DELETE FROM pin_failures WHERE client = ?").run(client);
  }

  /** May this client check a PIN now? If so, call done() with the outcome. */
  begin(client: string, now: number): PinCheck {
    const lockedUntil = this.row(client, now)?.locked_until ?? 0;
    if (lockedUntil > now) {
      return { allowed: false, retryAfterMs: lockedUntil - now };
    }
    const busy = this.inFlight.has(client);
    const pending = this.total.count(now) + this.inFlight.size;
    if (busy || pending >= PARTY_RULES.pinFailuresTotal) {
      return { allowed: false, retryAfterMs: busy ? 1_000 : 60_000 };
    }
    this.inFlight.add(client);
    return {
      allowed: true,
      done: (correct, at) => {
        this.inFlight.delete(client);
        if (correct) this.clear(client);
        else this.fail(client, at);
      },
    };
  }

  private fail(client: string, now: number): void {
    this.total.add(client, now);
    const failures = (this.row(client, now)?.failures ?? 0) + 1;
    const lockMs = lockoutMsAfter(failures);
    const lockedUntil = lockMs > 0 ? now + lockMs : 0;
    this.db
      .prepare(
        `INSERT INTO pin_failures (client, failures, last_failure_at, locked_until)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(client) DO UPDATE SET failures = excluded.failures,
           last_failure_at = excluded.last_failure_at,
           locked_until = excluded.locked_until`
      )
      .run(client, failures, now, lockedUntil);
  }
}

/** "Try again in 2 minutes" style wait, rounded up. */
export function waitText(ms: number): string {
  if (ms < 60_000) {
    const seconds = Math.max(1, Math.ceil(ms / 1000));
    return seconds === 1 ? "a second" : `${seconds} seconds`;
  }
  const minutes = Math.ceil(ms / 60_000);
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
}
