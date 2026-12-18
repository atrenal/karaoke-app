// @vitest-environment node
// Host controls over screens and people: removing TVs, guests and other hosts,
// pointing at a TV, the PIN switch, announcements and last call.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANNOUNCEMENT_RULES, CONTRACT_VERSION } from "@karaoke/shared";
import { SHORT } from "./helpers.ts";
import {
  actionId,
  startHarness,
  type Client,
  type Harness,
} from "./socket-harness.ts";

let h: Harness;
beforeEach(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.close();
});

type JoinOptions = { name?: string; hostToken?: string };

async function join(
  screen: "phone" | "tv" | "admin",
  { name, hostToken }: JoinOptions = {}
): Promise<{ c: Client; reply: any }> {
  const c = await h.client();
  const reply = await c.call("join", {
    contractVersion: CONTRACT_VERSION,
    roomCode: h.party.room.state.roomCode,
    screen,
    ...(name ? { name } : {}),
    ...(hostToken ? { hostToken } : {}),
  });
  await c.waitFor(() => true);
  return { c, reply };
}

/** An admin screen that set the PIN 1234, and its host token. */
async function hostAdmin(): Promise<{ admin: Client; token: string }> {
  const { c: admin } = await join("admin");
  const reply = await admin.call("set-pin", { pin: "1234" });
  expect(reply.ok).toBe(true);
  await admin.call("join", {
    contractVersion: CONTRACT_VERSION,
    roomCode: h.party.room.state.roomCode,
    screen: "admin",
    hostToken: reply.data.hostToken,
  });
  await admin.waitFor(s => s.you.isHost);
  return { admin, token: reply.data.hostToken };
}

/** A second host token, from a socket that unlocks before it joins. */
async function anotherToken(): Promise<string> {
  const c = await h.client();
  const reply = await c.call("host-unlock", { pin: "1234" });
  expect(reply.ok).toBe(true);
  c.socket.disconnect();
  return reply.data.hostToken;
}

/** Resolves with the next payload of a server event. */
const next = (c: Client, event: string) =>
  new Promise<unknown>(resolve => c.socket.once(event, resolve));

const act = (c: Client, event: string, payload: object) =>
  c.call(event, { actionId: actionId(), ...payload });

describe("kick-tv", () => {
  it("removes a TV: it is told, unjoined, and the host's list drops it", async () => {
    const { c: tv } = await join("tv");
    const { c: mirror } = await join("tv");
    const { admin } = await hostAdmin();
    const main = admin.latest().tvs.find(t => t.role === "main")!;
    const removed = next(tv, "removed");

    expect(await act(admin, "kick-tv", { tvId: main.id })).toEqual({
      ok: true,
      data: null,
    });
    await removed;
    // The mirror takes over at once: no grace period for a removed TV.
    await mirror.waitFor(s => s.you.tvRole === "main");
    const list = (await admin.waitFor(s => s.tvs.length === 1)).tvs;
    expect(list[0]).toMatchObject({ number: 2, role: "main" });
    expect(await tv.call("resync")).toMatchObject({ code: "NOT_JOINED" });
  });

  it("refuses the host's own TV, an unknown TV and a guest", async () => {
    const { c: tv } = await join("tv");
    const { token } = await hostAdmin();
    await tv.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: h.party.room.state.roomCode,
      screen: "tv",
      hostToken: token,
    });
    const own = (await tv.waitFor(s => s.you.isHost)).tvs[0];
    expect(await act(tv, "kick-tv", { tvId: own.id })).toMatchObject({
      code: "INVALID_PAYLOAD",
    });
    expect(await act(tv, "kick-tv", { tvId: "tv_gone00000" })).toMatchObject({
      code: "TV_NOT_FOUND",
    });
    const { c: bob } = await join("phone", { name: "Bob" });
    expect(await act(bob, "kick-tv", { tvId: own.id })).toMatchObject({
      code: "NOT_HOST",
    });
  });

  it("identify-tv sends that TV its number", async () => {
    await join("tv");
    const { c: second } = await join("tv");
    const { admin } = await hostAdmin();
    const target = admin.latest().tvs.find(t => t.number === 2)!;
    const shown = next(second, "identify");
    expect((await act(admin, "identify-tv", { tvId: target.id })).ok).toBe(
      true
    );
    expect(await shown).toEqual({ number: 2 });
  });
});

describe("host devices", () => {
  it("lists host devices to hosts only, and revokes one", async () => {
    const { admin, token } = await hostAdmin();
    const { c: tv } = await join("tv");
    const other = await anotherToken();
    const { c: phoneHost } = await join("admin", { hostToken: other });
    await phoneHost.waitFor(s => s.you.isHost);
    const hosts = (await admin.waitFor(s => s.hosts.length === 2)).hosts;
    expect(hosts.filter(d => d.you)).toHaveLength(1);
    expect(hosts.every(d => d.screens.includes("admin"))).toBe(true);
    expect(tv.latest().hosts).toEqual([]);

    const target = hosts.find(d => !d.you)!;
    expect(await act(admin, "revoke-host", { hostId: target.id })).toEqual({
      ok: true,
      data: null,
    });
    await phoneHost.waitFor(s => !s.you.isHost);
    await admin.waitFor(s => s.hosts.length === 1);
    expect(h.party.auth.isHost(token, h.party.room.now())).toBe(true);
    expect(h.party.auth.isHost(other, h.party.room.now())).toBe(false);
  });

  it("refuses to revoke yourself; null revokes every other device", async () => {
    const { admin } = await hostAdmin();
    const own = admin.latest().hosts.find(d => d.you)!;
    expect(await act(admin, "revoke-host", { hostId: own.id })).toMatchObject({
      code: "INVALID_PAYLOAD",
    });
    expect(
      await act(admin, "revoke-host", { hostId: "host_nobody000000" })
    ).toMatchObject({ code: "HOST_NOT_FOUND" });
    const { c: second } = await join("tv", { hostToken: await anotherToken() });
    await second.waitFor(s => s.you.isHost);
    expect((await act(admin, "revoke-host", { hostId: null })).ok).toBe(true);
    await second.waitFor(s => !s.you.isHost);
    expect(admin.latest().you.isHost).toBe(true);
  });
});

describe("set-pin-required", () => {
  it("off: TV and admin screens join as hosts and unlock needs no PIN", async () => {
    const { admin } = await hostAdmin();
    expect((await act(admin, "set-pin-required", { required: false })).ok).toBe(
      true
    );
    await admin.waitFor(s => !s.rules.pinRequired);
    const { c: tv, reply } = await join("tv");
    expect(reply.data.isHost).toBe(true);
    expect(typeof reply.data.hostToken).toBe("string");
    await tv.waitFor(s => s.you.isHost);
    const { c: bob, reply: phone } = await join("phone", { name: "Bob" });
    expect(phone.data.isHost).toBe(false);
    // Only a TV or admin screen in the room skips the PIN: not a phone, and not
    // a socket that hasn't joined with the room code.
    expect(await bob.call("host-unlock", {})).toMatchObject({
      code: "BAD_PIN",
    });
    const stranger = await h.client();
    expect(await stranger.call("host-unlock", {})).toMatchObject({
      code: "BAD_PIN",
    });
    const { c: page } = await join("admin");
    expect((await page.call("host-unlock", {})).ok).toBe(true);

    // Back on: every other device loses host rights.
    expect((await act(admin, "set-pin-required", { required: true })).ok).toBe(
      true
    );
    await tv.waitFor(s => !s.you.isHost && s.rules.pinRequired);
    expect(admin.latest().you.isHost).toBe(true);
    expect(await page.call("host-unlock", {})).toMatchObject({
      code: "BAD_PIN",
    });
  });

  it("goes back on, with last call off, when the party ends", async () => {
    const { admin } = await hostAdmin();
    await act(admin, "set-pin-required", { required: false });
    await act(admin, "set-queue-locked", { locked: true });
    const { c: tv } = await join("tv");
    await tv.waitFor(s => s.you.isHost);
    expect((await act(admin, "end-party", { newRoomCode: false })).ok).toBe(
      true
    );
    const after = await admin.waitFor(
      s => s.rules.pinRequired && !s.rules.queueLocked
    );
    expect(after.you.isHost).toBe(true);
    await tv.waitFor(s => !s.you.isHost);
  });

  it("can't be turned off before a PIN is set", async () => {
    const { c: alice } = await join("phone", { name: "Alice" });
    await alice.waitFor(s => s.you.isHost);
    expect(
      await act(alice, "set-pin-required", { required: false })
    ).toMatchObject({ code: "PIN_NOT_SET" });
  });
});

describe("announce and last call", () => {
  it("shows an announcement on every screen until it times out", async () => {
    const { admin } = await hostAdmin();
    const { c: tv } = await join("tv");
    await act(admin, "announce", { text: "  Pizza is here!  " });
    const shown = await tv.waitFor(s => s.announcement !== null);
    expect(shown.announcement?.text).toBe("Pizza is here!");
    h.clock.advance(ANNOUNCEMENT_RULES.showMs + 1);
    await tv.waitFor(s => s.announcement === null);
    await act(admin, "announce", { text: "Again" });
    await tv.waitFor(s => s.announcement?.text === "Again");
    await act(admin, "announce", { text: "" });
    await tv.waitFor(s => s.announcement === null);
  });

  it("locks the queue for guests, not for hosts", async () => {
    const { admin } = await hostAdmin();
    const { c: bob } = await join("phone", { name: "Bob" });
    await act(admin, "set-queue-locked", { locked: true });
    await bob.waitFor(s => s.rules.queueLocked);
    expect(await act(bob, "add-song", { trackId: SHORT.id })).toMatchObject({
      code: "QUEUE_LOCKED",
    });
    await act(admin, "set-queue-locked", { locked: false });
    await bob.waitFor(s => !s.rules.queueLocked);
    expect((await act(bob, "add-song", { trackId: SHORT.id })).ok).toBe(true);
  });
});

describe("kick-guest", () => {
  it("removes a guest's waiting songs, tells their phone and retires them", async () => {
    const { admin } = await hostAdmin();
    const { c: bob, reply } = await join("phone", { name: "Bob" });
    const bobId = reply.data.guestId;
    const { c: cara } = await join("phone", { name: "Cara" });
    await act(cara, "add-song", { trackId: SHORT.id });
    await act(bob, "add-song", { trackId: SHORT.id });
    await act(bob, "add-song", { trackId: SHORT.id });
    const removed = next(bob, "removed");

    expect((await act(admin, "kick-guest", { guestId: bobId })).ok).toBe(true);
    await removed;
    const after = await admin.waitFor(s => !s.guests.some(g => g.id === bobId));
    const queued = [
      ...(after.currentItem ? [after.currentItem] : []),
      ...(after.queue.scope === "full" ? after.queue.items : []),
    ];
    expect(queued.every(i => i.guestId !== bobId)).toBe(true);
    // Their token no longer resumes.
    const again = await h.client();
    expect(
      await again.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode: h.party.room.state.roomCode,
        screen: "phone",
        guestToken: reply.data.guestToken,
      })
    ).toMatchObject({ code: "UNKNOWN_GUEST" });
    expect(await act(admin, "kick-guest", { guestId: bobId })).toMatchObject({
      code: "UNKNOWN_GUEST",
    });
  });
});
