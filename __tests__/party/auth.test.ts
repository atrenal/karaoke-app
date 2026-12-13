// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PARTY_RULES } from "@karaoke/shared";
import {
  HostAuth,
  PIN_ATTEMPTS,
} from "../../packages/server/src/auth/host-auth.ts";
import {
  hashPin,
  hashToken,
  isPinHash,
  newToken,
  verifyPin,
} from "../../packages/server/src/auth/secrets.ts";
import { openDb } from "../../packages/server/src/store/db.ts";

describe("secrets", () => {
  it("hashes PINs with scrypt and verifies them", () => {
    const hash = hashPin("4821");
    expect(isPinHash(hash)).toBe(true);
    expect(hash).not.toContain("4821");
    expect(verifyPin("4821", hash)).toBe(true);
    expect(verifyPin("4822", hash)).toBe(false);
    expect(verifyPin("4821", "plaintext")).toBe(false);
    expect(hashPin("4821")).not.toBe(hash);
  });

  it("accepts only scrypt parameters this server could have used", () => {
    const [, , , , salt, key] = hashPin("4821").split("$");
    const make = (N: number, r: number, p: number, s = salt, k = key) =>
      ["scrypt", N, r, p, s, k].join("$");
    expect(isPinHash(make(16384, 8, 1))).toBe(true);
    expect(isPinHash(make(32768, 8, 1))).toBe(true);
    expect(isPinHash(make(8192, 8, 1))).toBe(false); // too weak
    expect(isPinHash(make(20000, 8, 1))).toBe(false); // not a power of two
    expect(isPinHash(make(16384, 0, 1))).toBe(false);
    expect(isPinHash(make(16384, 17, 1))).toBe(false);
    expect(isPinHash(make(16384, 8, 0))).toBe(false);
    expect(isPinHash(make(16384, 8, 5))).toBe(false);
    expect(isPinHash(make(1 << 20, 8, 1))).toBe(false); // over Node's memory limit
    expect(isPinHash(make(16384, 8, 1, "c2FsdA"))).toBe(false); // short salt
    expect(isPinHash(make(16384, 8, 1, salt, "a2V5"))).toBe(false); // short key
    expect(isPinHash(make(16384, 8, 1, salt, key + key + key))).toBe(false);
    expect(isPinHash("scrypt$1")).toBe(false);
  });

  it("issues URL-safe tokens and hashes them", () => {
    const token = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(token);
  });
});

describe("HostAuth", () => {
  const T0 = 1_000_000;

  it("needs a PIN before anyone can unlock", () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    expect(auth.pinSet()).toBe(false);
    expect(auth.unlock("1234", "c", T0)).toMatchObject({ code: "PIN_NOT_SET" });
  });

  it("sets the first PIN freely and returns a working host token", () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    const set = auth.setPin("1234", undefined, "c", T0);
    if (!set.ok) throw new Error(set.message);
    expect(auth.isHost(set.data.hostToken, T0)).toBe(true);
    expect(set.data.expiresAt).toBe(T0 + PARTY_RULES.hostTokenTtlMs);
    expect(auth.isHost(set.data.hostToken, set.data.expiresAt)).toBe(false);
    expect(auth.isHost(null, T0)).toBe(false);
    expect(auth.isHost(newToken(), T0)).toBe(false);
  });

  it("unlocks with the right PIN only", () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    auth.setPin("1234", undefined, "c", T0);
    expect(auth.unlock("9999", "c", T0)).toMatchObject({ code: "BAD_PIN" });
    const ok = auth.unlock("1234", "c", T0);
    expect(ok.ok && auth.isHost(ok.data.hostToken, T0)).toBe(true);
  });

  it("changing the PIN needs the current one and revokes every host token", () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    const first = auth.setPin("1234", undefined, "c", T0);
    if (!first.ok) throw new Error();
    expect(auth.setPin("5678", undefined, "c", T0)).toMatchObject({
      code: "PIN_ALREADY_SET",
    });
    expect(auth.setPin("5678", "0000", "c", T0)).toMatchObject({
      code: "BAD_PIN",
    });
    const changed = auth.setPin("5678", "1234", "c", T0);
    expect(changed.ok).toBe(true);
    expect(auth.isHost(first.data.hostToken, T0)).toBe(false);
    expect(auth.unlock("5678", "c", T0).ok).toBe(true);
  });

  it("rate-limits wrong PINs per client and overall", () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    auth.setPin("1234", undefined, "c", T0);
    for (let i = 0; i < PIN_ATTEMPTS.perClient; i++)
      auth.unlock("0000", "a", T0);
    expect(auth.unlock("1234", "a", T0)).toMatchObject({
      code: "RATE_LIMITED",
    });
    expect(auth.unlock("1234", "b", T0).ok).toBe(true);
    expect(auth.unlock("1234", "a", T0 + PIN_ATTEMPTS.windowMs).ok).toBe(true);
    for (let i = 0; i < PIN_ATTEMPTS.total; i++)
      auth.unlock("0000", `x${i}`, T0);
    expect(auth.unlock("1234", "fresh", T0)).toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("uses ADMIN_PIN_HASH from env and refuses to change it", () => {
    const auth = new HostAuth(openDb(":memory:"), hashPin("2468"));
    expect(auth.pinSet()).toBe(true);
    expect(auth.unlock("2468", "c", T0).ok).toBe(true);
    expect(auth.setPin("1111", "2468", "c", T0)).toMatchObject({
      code: "PIN_ALREADY_SET",
    });
  });

  it("refuses a plaintext ADMIN_PIN_HASH at boot", () => {
    expect(() => new HostAuth(openDb(":memory:"), "1234")).toThrow(/scrypt/);
  });
});
