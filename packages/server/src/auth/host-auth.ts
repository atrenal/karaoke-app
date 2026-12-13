// Host rights: an admin PIN (hash from ADMIN_PIN_HASH env, else set once and kept in
// SQLite) is exchanged for a host token that expires after 12 h. Changing the PIN
// revokes every host token.
import { ERROR_CODES, PARTY_RULES, fail, ok, type Ack } from "@karaoke/shared";
import { transaction, type Db } from "../store/db.ts";
import { META_KEYS } from "../room/types.ts";
import {
  hashPin,
  hashToken,
  isPinHash,
  newToken,
  verifyPin,
} from "./secrets.ts";

export type HostGrant = { hostToken: string; expiresAt: number };

/**
 * Failed PIN attempts allowed per client address, and in total, in a sliding minute.
 * The address is the socket's remote address: behind a reverse proxy every client
 * shares the proxy's, so only the total limit really applies there.
 */
export const PIN_ATTEMPTS = { perClient: 5, total: 20, windowMs: 60_000 };

export class HostAuth {
  private readonly db: Db;
  private readonly envHash: string | null;
  private failures: { client: string; at: number }[] = [];

  constructor(db: Db, envHash: string | null) {
    if (envHash !== null && !isPinHash(envHash)) {
      throw new Error(
        "ADMIN_PIN_HASH is not a scrypt hash (see packages/server/scripts/hash-pin.ts)"
      );
    }
    this.db = db;
    this.envHash = envHash;
  }

  private storedHash(): string | null {
    if (this.envHash) return this.envHash;
    const row = this.db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get(META_KEYS.pinHash) as { value: string } | undefined;
    return row?.value ?? null;
  }

  pinSet(): boolean {
    return this.storedHash() !== null;
  }

  private rateLimited(client: string, now: number): boolean {
    this.failures = this.failures.filter(
      f => now - f.at < PIN_ATTEMPTS.windowMs
    );
    const mine = this.failures.filter(f => f.client === client).length;
    return (
      mine >= PIN_ATTEMPTS.perClient ||
      this.failures.length >= PIN_ATTEMPTS.total
    );
  }

  /** Checks a PIN with rate limiting; returns an error ack or null when it matches. */
  private checkPin(pin: string, client: string, now: number) {
    const stored = this.storedHash();
    if (stored === null)
      return fail(ERROR_CODES.PIN_NOT_SET, "No host PIN has been set yet");
    if (this.rateLimited(client, now)) {
      return fail(
        ERROR_CODES.RATE_LIMITED,
        "Too many tries. Wait a minute and try again"
      );
    }
    if (verifyPin(pin, stored)) return null;
    this.failures.push({ client, at: now });
    return fail(ERROR_CODES.BAD_PIN, "That PIN isn't right");
  }

  unlock(pin: string, client: string, now: number): Ack<HostGrant> {
    const error = this.checkPin(pin, client, now);
    return error ?? ok(this.issue(now));
  }

  /** First PIN needs no auth. A change needs the current PIN and revokes all tokens. */
  setPin(
    pin: string,
    currentPin: string | undefined,
    client: string,
    now: number
  ): Ack<HostGrant> {
    if (this.envHash) {
      return fail(
        ERROR_CODES.PIN_ALREADY_SET,
        "The host PIN is set by the server's ADMIN_PIN_HASH"
      );
    }
    if (this.pinSet()) {
      if (currentPin === undefined) {
        return fail(
          ERROR_CODES.PIN_ALREADY_SET,
          "Enter the current PIN to change it"
        );
      }
      const error = this.checkPin(currentPin, client, now);
      if (error) return error;
    }
    const hash = hashPin(pin);
    // New hash, revoked tokens and the new token land together or not at all.
    return transaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO meta (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(META_KEYS.pinHash, hash);
      this.db.exec("DELETE FROM host_tokens");
      return ok(this.issue(now));
    });
  }

  private issue(now: number): HostGrant {
    const hostToken = newToken();
    const expiresAt = now + PARTY_RULES.hostTokenTtlMs;
    this.db.prepare("DELETE FROM host_tokens WHERE expires_at <= ?").run(now);
    this.db
      .prepare("INSERT INTO host_tokens (token_hash, expires_at) VALUES (?, ?)")
      .run(hashToken(hostToken), expiresAt);
    return { hostToken, expiresAt };
  }

  /** True while the token exists, is unexpired and hasn't been revoked. */
  isHost(hostToken: string | null, now: number): boolean {
    if (!hostToken) return false;
    const row = this.db
      .prepare("SELECT expires_at FROM host_tokens WHERE token_hash = ?")
      .get(hashToken(hostToken)) as { expires_at: number } | undefined;
    return row !== undefined && row.expires_at > now;
  }
}
