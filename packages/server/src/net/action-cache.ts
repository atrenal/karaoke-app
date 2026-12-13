// Idempotency: the first reply to each (identity, event, actionId) is remembered,
// so a retry after a dropped ack gets the same answer and is never applied twice.
// Kept in SQLite so a retry that straddles a restart is still answered.
//
// Only intents that carry an actionId are cached. None of them reply with a secret
// (join, host-unlock and set-pin carry no actionId), so no token is stored here.
import {
  ERROR_CODES,
  PARTY_RULES,
  canonicalJson,
  fail,
  isFinalReply,
  type Ack,
} from "@karaoke/shared";
import type { Db } from "../store/db.ts";

export const ACTION_REUSED = fail(
  ERROR_CODES.INVALID_PAYLOAD,
  "actionId already used for a different request"
);

export type ActionKey = { identity: string; event: string; actionId: string };

export { canonicalJson };

export function rememberable(reply: Ack<unknown>): boolean {
  return isFinalReply(reply);
}

type Row = { payload: string; reply: string };

export class ActionCache {
  private readonly db: Db;
  private readonly windowMs: number;
  private readonly maxPerIdentity: number;

  constructor(
    db: Db,
    windowMs: number = PARTY_RULES.idempotencyWindowMs,
    maxPerIdentity: number = PARTY_RULES.idempotencyMaxPerClient
  ) {
    this.db = db;
    this.windowMs = windowMs;
    this.maxPerIdentity = maxPerIdentity;
  }

  /** The remembered reply, ACTION_REUSED for a different payload, or undefined. */
  get(key: ActionKey, payload: string, now: number): Ack<unknown> | undefined {
    const row = this.db
      .prepare(
        `SELECT payload, reply FROM actions
         WHERE identity = ? AND event = ? AND action_id = ? AND at > ?`
      )
      .get(key.identity, key.event, key.actionId, now - this.windowMs) as
      | Row
      | undefined;
    if (!row) return undefined;
    return row.payload === payload
      ? (JSON.parse(row.reply) as Ack<unknown>)
      : ACTION_REUSED;
  }

  set(key: ActionKey, payload: string, reply: Ack<unknown>, now: number) {
    if (!rememberable(reply)) return;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO actions
           (identity, event, action_id, payload, reply, at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        key.identity,
        key.event,
        key.actionId,
        payload,
        JSON.stringify(reply),
        now
      );
    this.prune(key.identity, now);
  }

  /** Drops expired entries, and the oldest past the per-identity limit. */
  private prune(identity: string, now: number) {
    this.db
      .prepare("DELETE FROM actions WHERE at <= ?")
      .run(now - this.windowMs);
    this.db
      .prepare(
        `DELETE FROM actions WHERE identity = ? AND rowid NOT IN (
           SELECT rowid FROM actions WHERE identity = ?
           ORDER BY at DESC, rowid DESC LIMIT ?)`
      )
      .run(identity, identity, this.maxPerIdentity);
  }
}
