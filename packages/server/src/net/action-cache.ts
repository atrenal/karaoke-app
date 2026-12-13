// Idempotency: the first reply to each (client, actionId) is remembered, so a retry
// after a dropped ack gets the same answer and is never applied twice.
import { PARTY_RULES, type Ack } from "@karaoke/shared";

type Entry = { at: number; reply: Ack<unknown> };

export class ActionCache {
  private readonly clients = new Map<string, Map<string, Entry>>();
  private readonly windowMs: number;
  private readonly maxPerClient: number;

  constructor(
    windowMs: number = PARTY_RULES.idempotencyWindowMs,
    maxPerClient: number = PARTY_RULES.idempotencyMaxPerClient
  ) {
    this.windowMs = windowMs;
    this.maxPerClient = maxPerClient;
  }

  get(client: string, actionId: string, now: number): Ack<unknown> | undefined {
    const entry = this.clients.get(client)?.get(actionId);
    return entry && now - entry.at < this.windowMs ? entry.reply : undefined;
  }

  set(
    client: string,
    actionId: string,
    reply: Ack<unknown>,
    now: number
  ): void {
    let entries = this.clients.get(client);
    if (!entries) {
      entries = new Map();
      this.clients.set(client, entries);
    }
    entries.set(actionId, { at: now, reply });
    for (const [id, entry] of entries) {
      const stale = now - entry.at >= this.windowMs;
      if (!stale && entries.size <= this.maxPerClient) break;
      entries.delete(id);
    }
  }
}
