// PINs are stored only as scrypt hashes; tokens only as SHA-256 hashes. Neither is
// ever logged or sent back after issue. scrypt runs on libuv's thread pool, so a
// burst of PIN guesses doesn't stall the event loop (and every other socket).
import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 32 } as const;

function scryptAsync(
  secret: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(secret, salt, keyLength, options, (error, key) =>
      error ? reject(error) : resolve(key)
    )
  );
}

/** Format: scrypt$N$r$p$saltB64url$hashB64url */
export async function hashPin(
  pin: string,
  salt = randomBytes(16)
): Promise<string> {
  const { N, r, p, keyLength } = SCRYPT;
  const key = await scryptAsync(pin, salt, keyLength, { N, r, p });
  return [
    "scrypt",
    N,
    r,
    p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

/** scrypt needs 128·N·r bytes; Node refuses more than this by default. */
const SCRYPT_MAX_MEMORY = 32 * 1024 * 1024;

/**
 * A hash this server could have made: N a power of two from 2^14, r 1–16, p 1–4,
 * memory within Node's default limit, a salt of 16+ bytes and a 32–64 byte key.
 * Anything else is refused at boot rather than making every unlock slow or throw.
 */
export function isPinHash(value: string): boolean {
  const match =
    /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/.exec(
      value
    );
  if (!match) return false;
  const [N, r, p] = match.slice(1, 4).map(Number);
  const salt = Buffer.from(match[4], "base64url").length;
  const key = Buffer.from(match[5], "base64url").length;
  return (
    N >= 16384 &&
    (N & (N - 1)) === 0 &&
    r >= 1 &&
    r <= 16 &&
    p >= 1 &&
    p <= 4 &&
    128 * N * r <= SCRYPT_MAX_MEMORY &&
    salt >= 16 &&
    key >= 32 &&
    key <= 64
  );
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  if (!isPinHash(stored)) return false;
  const [, n, r, p, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "base64url");
  const actual = await scryptAsync(
    pin,
    Buffer.from(salt, "base64url"),
    expected.length,
    { N: Number(n), r: Number(r), p: Number(p) }
  );
  return timingSafeEqual(actual, expected);
}

/** 32 URL-safe characters (24 random bytes). Matches GuestTokenSchema/HostTokenSchema. */
export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}
