// PINs are stored only as scrypt hashes; tokens only as SHA-256 hashes. Neither is
// ever logged or sent back after issue.
import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 32 } as const;

/** Format: scrypt$N$r$p$saltB64url$hashB64url */
export function hashPin(pin: string, salt = randomBytes(16)): string {
  const { N, r, p, keyLength } = SCRYPT;
  const key = scryptSync(pin, salt, keyLength, { N, r, p });
  return [
    "scrypt",
    N,
    r,
    p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export function isPinHash(value: string): boolean {
  return /^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/.test(value);
}

export function verifyPin(pin: string, stored: string): boolean {
  if (!isPinHash(stored)) return false;
  const [, n, r, p, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "base64url");
  const actual = scryptSync(
    pin,
    Buffer.from(salt, "base64url"),
    expected.length,
    {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    }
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
