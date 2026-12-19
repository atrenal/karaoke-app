// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PARTY_RULES } from "@karaoke/shared";
import { HostAuth } from "../../packages/server/src/auth/host-auth.ts";
import {
  lockoutMsAfter,
  waitText,
} from "../../packages/server/src/auth/pin-guard.ts";
import {
  hashPin,
  hashToken,
  isPinHash,
  newToken,
  verifyPin,
} from "../../packages/server/src/auth/secrets.ts";
import { openDb } from "../../packages/server/src/store/db.ts";

describe("secrets", () => {
  it("hashes PINs with scrypt and verifies them", async () => {
    const hash = await hashPin("4821");
    expect(isPinHash(hash)).toBe(true);
    expect(hash).not.toContain("4821");
    expect(await verifyPin("4821", hash)).toBe(true);
    expect(await verifyPin("4822", hash)).toBe(false);
    expect(await verifyPin("4821", "plaintext")).toBe(false);
    expect(await hashPin("4821")).not.toBe(hash);
  });

  it("accepts only scrypt parameters this server could have used", async () => {
    const [, , , , salt, key] = (await hashPin("4821")).split("$");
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
  const STEP = PARTY_RULES.pinFailuresPerLockout;

  async function withPin(pin = "1234") {
    const db = openDb(":memory:");
    const auth = new HostAuth(db, null);
    await auth.setPin(pin, undefined, "owner", T0);
    return { db, auth };
  }

  it("keeps the PIN on while ADMIN_PIN_HASH is set", async () => {
    const auth = new HostAuth(openDb(":memory:"), await hashPin("2468"));
    expect(auth.setPinRequired(false, null)).toMatchObject({
      code: "PIN_ALREADY_SET",
    });
    expect(auth.pinRequired()).toBe(true);
  });

  it("skips the PIN while it is off only for a screen in the room", async () => {
    const { auth } = await withPin();
    expect(auth.setPinRequired(false, null).ok).toBe(true);
    expect((await auth.unlock(undefined, "c", T0, true)).ok).toBe(true);
    expect(await auth.unlock(undefined, "c", T0, false)).toMatchObject({
      code: "BAD_PIN",
    });
  });

  it("needs a PIN before anyone can unlock", async () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    expect(auth.pinSet()).toBe(false);
    expect(await auth.unlock("1234", "c", T0)).toMatchObject({
      code: "PIN_NOT_SET",
    });
  });

  it("sets the first PIN freely and returns a working host token", async () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    const set = await auth.setPin("1234", undefined, "c", T0);
    if (!set.ok) throw new Error(set.message);
    expect(auth.isHost(set.data.hostToken, T0)).toBe(true);
    expect(set.data.expiresAt).toBe(T0 + PARTY_RULES.hostTokenTtlMs);
    expect(auth.isHost(set.data.hostToken, set.data.expiresAt)).toBe(false);
    expect(auth.isHost(null, T0)).toBe(false);
    expect(auth.isHost(newToken(), T0)).toBe(false);
  });

  it("unlocks with the right PIN only", async () => {
    const { auth } = await withPin();
    expect(await auth.unlock("9999", "c", T0)).toMatchObject({
      code: "BAD_PIN",
    });
    const ok = await auth.unlock("1234", "c", T0);
    expect(ok.ok && auth.isHost(ok.data.hostToken, T0)).toBe(true);
  });

  it("changing the PIN needs the current one and revokes every host token", async () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    const first = await auth.setPin("1234", undefined, "c", T0);
    if (!first.ok) throw new Error();
    expect(await auth.setPin("5678", undefined, "c", T0)).toMatchObject({
      code: "PIN_ALREADY_SET",
    });
    expect(await auth.setPin("5678", "0000", "c", T0)).toMatchObject({
      code: "BAD_PIN",
    });
    const changed = await auth.setPin("5678", "1234", "c", T0);
    expect(changed.ok).toBe(true);
    expect(auth.isHost(first.data.hostToken, T0)).toBe(false);
    expect((await auth.unlock("5678", "c", T0)).ok).toBe(true);
  });

  it("lets only one of two racing first PINs win", async () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    const [a, b] = await Promise.all([
      auth.setPin("1111", undefined, "a", T0),
      auth.setPin("2222", undefined, "b", T0),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    const loser = a.ok ? b : a;
    expect(loser).toMatchObject({ code: "PIN_ALREADY_SET" });
    const winner = a.ok ? "1111" : "2222";
    expect((await auth.unlock(winner, "c", T0)).ok).toBe(true);
  });

  it("locks an address out after every few wrong PINs, for longer each time", async () => {
    const { auth } = await withPin();
    let t = T0;
    for (let i = 0; i < STEP; i++) await auth.unlock("0000", "a", t);
    const locked = await auth.unlock("1234", "a", t);
    expect(locked).toMatchObject({ code: "RATE_LIMITED" });
    expect(locked.ok || locked.message).toMatch(/a minute/);
    expect((await auth.unlock("1234", "b", t)).ok).toBe(true);

    t += PARTY_RULES.pinLockoutBaseMs;
    for (let i = 0; i < STEP; i++) await auth.unlock("0000", "a", t);
    t += PARTY_RULES.pinLockoutBaseMs;
    expect(await auth.unlock("1234", "a", t)).toMatchObject({
      code: "RATE_LIMITED",
    });
    t += PARTY_RULES.pinLockoutBaseMs;
    expect((await auth.unlock("1234", "a", t)).ok).toBe(true);
    // A correct PIN starts the count again.
    for (let i = 0; i < STEP - 1; i++) await auth.unlock("0000", "a", t);
    expect((await auth.unlock("1234", "a", t)).ok).toBe(true);
  });

  it("keeps a lockout across a restart", async () => {
    const { db, auth } = await withPin();
    for (let i = 0; i < STEP; i++) await auth.unlock("0000", "a", T0);
    const restarted = new HostAuth(db, null);
    expect(await restarted.unlock("1234", "a", T0 + 1_000)).toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("forgets old wrong PINs after a quiet day", async () => {
    const { auth } = await withPin();
    for (let i = 0; i < STEP - 1; i++) await auth.unlock("0000", "a", T0);
    const later = T0 + PARTY_RULES.pinFailureResetMs;
    expect(await auth.unlock("0000", "a", later)).toMatchObject({
      code: "BAD_PIN",
    });
    expect((await auth.unlock("1234", "a", later)).ok).toBe(true);
  });

  it("checks one PIN at a time per address", async () => {
    const { auth } = await withPin();
    const guesses = await Promise.all(
      Array.from({ length: 10 }, () => auth.unlock("0000", "a", T0))
    );
    const codes = guesses.map(g => (g.ok ? "ok" : g.code));
    expect(codes.filter(c => c === "BAD_PIN")).toHaveLength(1);
    expect(codes.filter(c => c === "RATE_LIMITED")).toHaveLength(9);
  });

  it("limits wrong PINs across all addresses in a sliding minute", async () => {
    const { auth } = await withPin();
    for (let i = 0; i < PARTY_RULES.pinFailuresTotal; i++) {
      await auth.unlock("0000", `x${i}`, T0);
    }
    expect(await auth.unlock("1234", "fresh", T0)).toMatchObject({
      code: "RATE_LIMITED",
    });
    const later = T0 + PARTY_RULES.pinFailureWindowMs;
    expect((await auth.unlock("1234", "fresh", later)).ok).toBe(true);
  });

  it("uses ADMIN_PIN_HASH from env and refuses to change it", async () => {
    const auth = new HostAuth(openDb(":memory:"), await hashPin("2468"));
    expect(auth.pinSet()).toBe(true);
    expect((await auth.unlock("2468", "c", T0)).ok).toBe(true);
    expect(await auth.setPin("1111", "2468", "c", T0)).toMatchObject({
      code: "PIN_ALREADY_SET",
    });
  });

  it("refuses a plaintext ADMIN_PIN_HASH at boot", () => {
    expect(() => new HostAuth(openDb(":memory:"), "1234")).toThrow(/scrypt/);
  });
});

describe("lockout lengths", () => {
  it("doubles with each lockout and stops at the maximum", () => {
    const step = PARTY_RULES.pinFailuresPerLockout;
    const base = PARTY_RULES.pinLockoutBaseMs;
    expect(lockoutMsAfter(0)).toBe(0);
    expect(lockoutMsAfter(step - 1)).toBe(0);
    expect(lockoutMsAfter(step)).toBe(base);
    expect(lockoutMsAfter(step + 1)).toBe(0);
    expect(lockoutMsAfter(2 * step)).toBe(2 * base);
    expect(lockoutMsAfter(3 * step)).toBe(4 * base);
    expect(lockoutMsAfter(1000 * step)).toBe(PARTY_RULES.pinLockoutMaxMs);
  });

  it("says how long to wait in words", () => {
    expect(waitText(400)).toBe("a second");
    expect(waitText(30_000)).toBe("30 seconds");
    expect(waitText(60_000)).toBe("a minute");
    expect(waitText(61_000)).toBe("2 minutes");
  });
});
