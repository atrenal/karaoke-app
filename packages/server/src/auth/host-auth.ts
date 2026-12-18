// Host rights: an admin PIN (hash from ADMIN_PIN_HASH env, else set once and kept in
// SQLite) is exchanged for a host token that expires after 12 h. Changing the PIN
// revokes every host token. PIN checks are async (scrypt on the thread pool) and
// limited by pin-guard.ts. The host can turn the PIN off: then unlock needs none and
// TV and admin screens are made hosts as they join (gateway). Turning it back on, or
// revoke-host, deletes other devices' tokens.
import {
  ERROR_CODES,
  PARTY_RULES,
  fail,
  ok,
  type Ack,
  type AckError,
} from "@karaoke/shared";
import { transaction, type Db } from "../store/db.ts";
import { META_KEYS } from "../room/types.ts";
import { PinGuard, waitText } from "./pin-guard.ts";
import {
  hashPin,
  hashToken,
  isPinHash,
  newToken,
  verifyPin,
} from "./secrets.ts";

const PIN_CHANGED = fail(
  ERROR_CODES.PIN_ALREADY_SET,
  "The host PIN changed while checking. Try again"
);

export type HostGrant = { hostToken: string; expiresAt: number };

export class HostAuth {
  private readonly db: Db;
  private readonly envHash: string | null;
  private readonly guard: PinGuard;

  constructor(db: Db, envHash: string | null) {
    if (envHash !== null && !isPinHash(envHash)) {
      throw new Error(
        "ADMIN_PIN_HASH is not a scrypt hash (see packages/server/scripts/hash-pin.ts)"
      );
    }
    this.db = db;
    this.envHash = envHash;
    this.guard = new PinGuard(db);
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

  /** False only while a PIN is set and the host turned it off. */
  pinRequired(): boolean {
    if (this.envHash || !this.pinSet()) return true;
    const row = this.db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get(META_KEYS.pinOff) as { value: string } | undefined;
    return row?.value !== "true";
  }

  /**
   * Host only (checked by the gateway). Turning it back on revokes every token but
   * keepToken, the caller's.
   */
  setPinRequired(required: boolean, keepToken: string | null): Ack<null> {
    if (!required && this.envHash) {
      return fail(
        ERROR_CODES.PIN_ALREADY_SET,
        "The server's ADMIN_PIN_HASH keeps the PIN on"
      );
    }
    if (!required && !this.pinSet()) {
      return fail(ERROR_CODES.PIN_NOT_SET, "Set a host PIN first");
    }
    this.db
      .prepare(
        `INSERT INTO meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(META_KEYS.pinOff, String(!required));
    if (required) this.revokeAllExcept(keepToken);
    return ok(null);
  }

  /** Deletes the tokens with these hashes: their sockets lose host rights at once. */
  revoke(tokenHashes: readonly string[]): void {
    const del = this.db.prepare("DELETE FROM host_tokens WHERE token_hash = ?");
    for (const hash of tokenHashes) del.run(hash);
  }

  /** Every token but keepToken goes. */
  revokeAllExcept(keepToken: string | null): void {
    this.db
      .prepare("DELETE FROM host_tokens WHERE token_hash <> ?")
      .run(keepToken ? hashToken(keepToken) : "");
  }

  /** A token without a PIN, for a TV or admin screen while the PIN is off. */
  grantWithoutPin(now: number): HostGrant | null {
    return this.pinRequired() ? null : this.issue(now);
  }

  /**
   * Checks a PIN against the stored hash under the wrong-PIN limits (pin-guard.ts).
   * Returns an error ack, or the hash it matched so a caller can tell whether the
   * PIN changed while scrypt ran.
   */
  private async checkPin(
    pin: string,
    client: string,
    now: number
  ): Promise<AckError | { matched: string }> {
    const stored = this.storedHash();
    if (stored === null)
      return fail(ERROR_CODES.PIN_NOT_SET, "No host PIN has been set yet");
    const check = this.guard.begin(client, now);
    if (!check.allowed) {
      return fail(
        ERROR_CODES.RATE_LIMITED,
        `Too many wrong PINs. Try again in ${waitText(check.retryAfterMs)}`
      );
    }
    let correct = false;
    try {
      correct = await verifyPin(pin, stored);
    } finally {
      check.done(correct, now);
    }
    return correct
      ? { matched: stored }
      : fail(ERROR_CODES.BAD_PIN, "That PIN isn't right");
  }

  /**
   * `screenInRoom`: the socket joined as a TV or admin screen with the room code.
   * Only such a screen skips the PIN while it is off.
   */
  async unlock(
    pin: string | undefined,
    client: string,
    now: number,
    screenInRoom = false
  ): Promise<Ack<HostGrant>> {
    const free = screenInRoom ? this.grantWithoutPin(now) : null;
    if (free) return ok(free);
    if (pin === undefined) {
      return this.pinSet()
        ? fail(ERROR_CODES.BAD_PIN, "Enter the host PIN")
        : fail(ERROR_CODES.PIN_NOT_SET, "No host PIN has been set yet");
    }
    const result = await this.checkPin(pin, client, now);
    if ("ok" in result) return result;
    if (this.storedHash() !== result.matched) {
      return fail(
        ERROR_CODES.BAD_PIN,
        "The host PIN just changed. Enter the new one"
      );
    }
    return ok(this.issue(now));
  }

  /**
   * First PIN needs no auth. A change needs the current PIN and revokes all tokens.
   * scrypt runs outside the transaction, so the write re-checks that nobody set or
   * changed the PIN in the meantime.
   */
  async setPin(
    pin: string,
    currentPin: string | undefined,
    client: string,
    now: number
  ): Promise<Ack<HostGrant>> {
    if (this.envHash) {
      return fail(
        ERROR_CODES.PIN_ALREADY_SET,
        "The host PIN is set by the server's ADMIN_PIN_HASH"
      );
    }
    let expected: string | null = null;
    if (this.pinSet()) {
      if (currentPin === undefined) {
        return fail(
          ERROR_CODES.PIN_ALREADY_SET,
          "Enter the current PIN to change it"
        );
      }
      const result = await this.checkPin(currentPin, client, now);
      if ("ok" in result) return result;
      expected = result.matched;
    }
    const hash = await hashPin(pin);
    // New hash, revoked tokens and the new token land together or not at all.
    return transaction(this.db, () => {
      if (this.storedHash() !== expected) return PIN_CHANGED;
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

  /**
   * Host rights for the party's first guest: only while no PIN is set and no
   * unexpired host token exists. Null otherwise.
   */
  grantFirstHost(now: number): HostGrant | null {
    if (this.pinSet()) return null;
    const held = this.db
      .prepare("SELECT 1 FROM host_tokens WHERE expires_at > ? LIMIT 1")
      .get(now);
    return held ? null : this.issue(now);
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
