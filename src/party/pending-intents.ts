// One actionId per intent until the server gives a final answer. A retry after a
// lost ack (or a retryable failure) reuses the id, so the server's action cache
// answers it instead of applying it a second time. A final reply frees the intent,
// so doing the same thing again later is a new action.
import {
  PARTY_RULES,
  canonicalJson,
  isFinalReply,
  newActionId,
  type Ack,
} from "@karaoke/shared";

type Pending = { actionId: string; since: number };

export class PendingIntents {
  private readonly pending = new Map<string, Pending>();
  private readonly now: () => number;
  private readonly lifetimeMs: number;

  constructor(
    now: () => number,
    lifetimeMs: number = PARTY_RULES.idempotencyWindowMs
  ) {
    this.now = now;
    this.lifetimeMs = lifetimeMs;
  }

  /** The actionId for this intent: the pending one if a try is unanswered, else new. */
  idFor(event: string, payload: object): { key: string; actionId: string } {
    const key = `${event} ${canonicalJson(payload)}`;
    const now = this.now();
    const held = this.pending.get(key);
    if (held && now - held.since < this.lifetimeMs) {
      return { key, actionId: held.actionId };
    }
    const actionId = newActionId();
    this.pending.set(key, { actionId, since: now });
    return { key, actionId };
  }

  /** Frees the intent once the reply is final; keeps it for a retry otherwise. */
  settle(key: string, reply: Ack<unknown>): void {
    if (isFinalReply(reply)) this.pending.delete(key);
  }

  get size(): number {
    return this.pending.size;
  }
}
