// @vitest-environment node
// Socket-level checks for the semantics pinned in CONTRACT.md during the PR 1 review:
// idempotency scope, PIN limits per address, version continuity and presence.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION, PARTY_RULES } from "@karaoke/shared";
import { SHORT, LONG } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

const open: Harness[] = [];
let dir: string | null = null;

async function harness(env: Record<string, string> = {}) {
  const h = await startHarness(env);
  open.push(h);
  return h;
}

afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
  // SQLite can still be removing its -wal/-shm files as the folder goes, which
  // makes a single pass fail with ENOTEMPTY; retrying lets it finish.
  if (dir) {
    rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  }
  dir = null;
});

async function phone(h: Harness, name: string, guestToken?: string) {
  const c = await h.client();
  const reply = await c.call("join", {
    contractVersion: CONTRACT_VERSION,
    roomCode: h.party.room.state.roomCode,
    screen: "phone",
    ...(guestToken ? { guestToken } : { name }),
  });
  return {
    c,
    guestId: reply.data.guestId as string,
    token: reply.data.guestToken as string,
  };
}

async function admin(h: Harness) {
  const c = await h.client();
  await c.call("join", {
    contractVersion: CONTRACT_VERSION,
    roomCode: h.party.room.state.roomCode,
    screen: "admin",
  });
  return c;
}

describe("idempotency over the wire", () => {
  it("answers a retry from a new socket for the same guest", async () => {
    const h = await harness();
    const alice = await phone(h, "Alice");
    const id = actionId();
    const first = await alice.c.call("add-song", {
      actionId: id,
      trackId: SHORT.id,
    });
    alice.c.socket.close();
    const again = await phone(h, "", alice.token);
    expect(again.guestId).toBe(alice.guestId);
    expect(
      await again.c.call("add-song", { actionId: id, trackId: SHORT.id })
    ).toEqual(first);
    expect(h.party.room.state.queue).toHaveLength(1);
  });

  it("refuses the same actionId with a different payload", async () => {
    const h = await harness();
    const { c } = await phone(h, "Alice");
    const id = actionId();
    await c.call("add-song", { actionId: id, trackId: SHORT.id });
    expect(
      await c.call("add-song", { actionId: id, trackId: LONG.id })
    ).toMatchObject({ ok: false, code: "INVALID_PAYLOAD" });
    expect(h.party.room.state.queue).toHaveLength(1);
  });

  it("keeps actionIds of different guests and events apart", async () => {
    const h = await harness();
    const alice = await phone(h, "Alice");
    const bob = await phone(h, "Bob");
    const id = actionId();
    await alice.c.call("add-song", { actionId: id, trackId: LONG.id });
    const b = await bob.c.call("add-song", { actionId: id, trackId: SHORT.id });
    expect(b).toMatchObject({ ok: true });
    expect(
      await bob.c.call("remove-song", {
        actionId: id,
        queueItemId: b.data.queueItemId,
      })
    ).toEqual({ ok: true, data: null });
  });

  it("answers a retry after a restart", async () => {
    dir = mkdtempSync(join(tmpdir(), "party-"));
    const env = { KARAOKE_DB: join(dir, "k.db") };
    const before = await harness(env);
    const alice = await phone(before, "Alice");
    const id = actionId();
    const first = await alice.c.call("add-song", {
      actionId: id,
      trackId: SHORT.id,
    });
    await open.pop()!.close();

    const after = await harness(env);
    const again = await phone(after, "", alice.token);
    expect(
      await again.c.call("add-song", { actionId: id, trackId: SHORT.id })
    ).toEqual(first);
    expect(after.party.room.state.queue).toHaveLength(1);
  });
});

describe("host PIN", () => {
  it("counts wrong PINs per address, whichever socket sends them", async () => {
    const h = await harness();
    const owner = await admin(h);
    await owner.call("set-pin", { pin: "1234" });
    for (let i = 0; i < PARTY_RULES.pinFailuresPerLockout; i++) {
      const guesser = await admin(h);
      expect(await guesser.call("host-unlock", { pin: "0000" })).toMatchObject({
        code: "BAD_PIN",
      });
    }
    const late = await admin(h);
    expect(await late.call("host-unlock", { pin: "1234" })).toMatchObject({
      code: "RATE_LIMITED",
    });
    h.clock.advance(PARTY_RULES.pinLockoutBaseMs);
    expect(await late.call("host-unlock", { pin: "1234" })).toMatchObject({
      ok: true,
    });
  });
});

describe("versions across a restart", () => {
  it("keeps increasing even when the clock comes back behind", async () => {
    dir = mkdtempSync(join(tmpdir(), "party-"));
    const env = { KARAOKE_DB: join(dir, "k.db") };
    const before = await harness(env);
    const screen = await admin(before);
    const { c } = await phone(before, "Alice");
    for (let i = 0; i < 3; i++) {
      await c.call("update-profile", {
        actionId: actionId(),
        name: `Alice ${i}`,
      });
    }
    const last = await screen.waitFor(s => s.guests[0]?.name === "Alice 2");
    await open.pop()!.close();

    // A fresh FakeClock starts at the same time as before, behind the stored version.
    const after = await harness(env);
    expect(after.clock.now()).toBeLessThanOrEqual(last.version);
    const again = await admin(after);
    const first = await again.waitFor(() => true);
    expect(first.version).toBeGreaterThan(last.version);
  });
});

describe("presence", () => {
  it("counts any event as seen, without a new snapshot", async () => {
    const h = await harness();
    const { c, guestId } = await phone(h, "Alice");
    const count = c.snapshots.length;
    h.clock.advance(60_000);
    await c.call("time-sync", { clientSentAt: 1 });
    expect(h.party.room.state.guests.get(guestId)?.lastSeenAt).toBe(
      h.clock.now()
    );
    expect(c.snapshots).toHaveLength(count);
  });
});
