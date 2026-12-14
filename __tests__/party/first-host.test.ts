// @vitest-environment node
// The first guest becomes the host (#107): while no PIN is set and nobody holds
// host rights, the first phone to register gets a host token with its join.
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { HostAuth } from "../../packages/server/src/auth/host-auth.ts";
import { hashPin } from "../../packages/server/src/auth/secrets.ts";
import { openDb } from "../../packages/server/src/store/db.ts";
import { startHarness, type Harness } from "./socket-harness.ts";

const T0 = 1_000_000;

describe("HostAuth.grantFirstHost", () => {
  it("grants once, until the token expires", () => {
    const auth = new HostAuth(openDb(":memory:"), null);
    const grant = auth.grantFirstHost(T0);
    expect(grant).not.toBeNull();
    expect(auth.isHost(grant!.hostToken, T0)).toBe(true);
    expect(auth.grantFirstHost(T0 + 1)).toBeNull();
    expect(auth.grantFirstHost(grant!.expiresAt)).not.toBeNull();
  });

  it("never grants once a PIN is set, by the host or by env", async () => {
    const stored = new HostAuth(openDb(":memory:"), null);
    await stored.setPin("1234", undefined, "owner", T0);
    expect(stored.grantFirstHost(T0 + 13 * 3_600_000)).toBeNull();
    const env = new HostAuth(openDb(":memory:"), await hashPin("1234"));
    expect(env.grantFirstHost(T0)).toBeNull();
  });
});

describe("first guest over the socket", () => {
  let h: Harness;
  afterEach(async () => h.close());

  const joinPhone = async (name?: string, extra: object = {}) => {
    const c = await h.client();
    const reply = await c.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: h.party.room.state.roomCode,
      screen: "phone",
      name,
      ...extra,
    });
    return { c, reply };
  };

  it("makes the first phone host, and nobody after it", async () => {
    h = await startHarness();
    const tv = await h.client();
    await tv.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: h.party.room.state.roomCode,
      screen: "tv",
    });
    const first = await joinPhone("Alice");
    expect(first.reply.data).toMatchObject({ isHost: true });
    const hostToken = first.reply.data.hostToken;
    expect(hostToken).toMatch(/^[A-Za-z0-9_-]{32,64}$/);
    const snap = await first.c.waitFor(s => s.you.isHost);
    expect(snap.queue.scope).toBe("full");

    const second = await joinPhone("Bob");
    expect(second.reply.data).toMatchObject({ isHost: false, hostToken: null });

    // Coming back with its tokens keeps host rights, without a new token.
    const back = await joinPhone(undefined, {
      guestToken: first.reply.data.guestToken,
      hostToken,
    });
    expect(back.reply.data).toMatchObject({ isHost: true, hostToken: null });
  });

  it("grants nothing once the host PIN is set", async () => {
    h = await startHarness();
    const admin = await h.client();
    expect((await admin.call("set-pin", { pin: "1234" })).ok).toBe(true);
    const first = await joinPhone("Alice");
    expect(first.reply.data).toMatchObject({ isHost: false, hostToken: null });
  });
});
