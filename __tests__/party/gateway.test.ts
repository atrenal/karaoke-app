// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PARTY_RULES,
  AckErrorSchema,
  AddSongResultSchema,
  CONTRACT_VERSION,
  HostUnlockResultSchema,
  JoinResultSchema,
  RoomSnapshotSchema,
  TimeSyncResultSchema,
  ackSchema,
} from "@karaoke/shared";
import { z } from "zod";
import { runSafely } from "../../packages/server/src/net/gateway.ts";
import { SHORT, LONG } from "./helpers.ts";
import {
  actionId,
  startHarness,
  type Client,
  type Harness,
} from "./socket-harness.ts";

const okOf = <T extends z.ZodType>(schema: T) => ackSchema(schema);
const NullAck = okOf(z.null());

let h: Harness;
beforeEach(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.close();
});

async function tv(): Promise<Client> {
  const c = await h.client();
  expect(
    JoinResultSchema.parse(
      (
        await c.call("join", {
          contractVersion: CONTRACT_VERSION,
          roomCode: h.party.room.state.roomCode,
          screen: "tv",
        })
      ).data
    )
  ).toMatchObject({ guestId: null });
  await c.waitFor(() => true);
  return c;
}

async function phone(name: string, roomCode = h.party.room.state.roomCode) {
  const c = await h.client();
  const reply = okOf(JoinResultSchema).parse(
    await c.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode,
      screen: "phone",
      name,
    })
  );
  if (!reply.ok) throw new Error(reply.message);
  return { c, guestId: reply.data.guestId!, token: reply.data.guestToken! };
}

describe("joining", () => {
  it("lets the TV join with the room code", async () => {
    const screen = await tv();
    expect(screen.latest().roomCode).toBe(h.party.room.state.roomCode);
    expect(screen.latest().you).toMatchObject({ screen: "tv", tvRole: "main" });
  });

  it("needs the room code or a host token from the TV and admin screens", async () => {
    const c = await h.client();
    for (const screen of ["tv", "admin"]) {
      expect(
        await c.call("join", { contractVersion: CONTRACT_VERSION, screen })
      ).toMatchObject({ code: "INVALID_PAYLOAD" });
      expect(
        await c.call("join", {
          contractVersion: CONTRACT_VERSION,
          screen,
          hostToken: "x".repeat(32),
        })
      ).toMatchObject({ code: "BAD_ROOM_CODE" });
    }
    // Unlocking works before joining, and the token then stands in for the code.
    const set = await c.call("set-pin", { pin: "1234" });
    expect(set.ok).toBe(true);
    expect(c.snapshots).toHaveLength(0);
    const joined = await c.call("join", {
      contractVersion: CONTRACT_VERSION,
      screen: "tv",
      hostToken: set.data.hostToken,
    });
    expect(joined).toMatchObject({ ok: true, data: { isHost: true } });
    const snap = await c.waitFor(s => s.you.screen === "tv");
    expect(snap.roomCode).toBe(h.party.room.state.roomCode);
  });

  it("limits wrong room codes per address", async () => {
    const c = await h.client();
    const wrong = h.party.room.state.roomCode === "ZZZZ" ? "YYYY" : "ZZZZ";
    const attempt = (roomCode: string) =>
      c.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode,
        screen: "tv",
      });
    for (let i = 0; i < PARTY_RULES.roomCodeFailuresPerClient; i++) {
      expect(await attempt(wrong)).toMatchObject({ code: "BAD_ROOM_CODE" });
    }
    const right = h.party.room.state.roomCode;
    expect(await attempt(right)).toMatchObject({ code: "RATE_LIMITED" });
    h.clock.advance(PARTY_RULES.roomCodeFailureWindowMs);
    expect(await attempt(right)).toMatchObject({ ok: true });
  });

  it("needs the right room code from phones", async () => {
    const c = await h.client();
    expect(
      AckErrorSchema.parse(
        await c.call("join", {
          contractVersion: CONTRACT_VERSION,
          screen: "phone",
          name: "A",
        })
      ).code
    ).toBe("INVALID_PAYLOAD");
    const wrong = h.party.room.state.roomCode === "ZZZZ" ? "YYYY" : "ZZZZ";
    expect(
      await c.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode: wrong,
        screen: "phone",
        name: "A",
      })
    ).toMatchObject({ code: "BAD_ROOM_CODE" });
  });

  it("refuses a client built for another contract version", async () => {
    const c = await h.client();
    for (const contractVersion of [CONTRACT_VERSION + 1, undefined, "x"]) {
      expect(
        await c.call("join", {
          contractVersion,
          screen: "tv",
          roomCode: "ABCD",
        })
      ).toMatchObject({ ok: false, code: "CONTRACT_MISMATCH" });
    }
    expect(c.snapshots).toHaveLength(0);
  });

  it("registers a phone once and resumes it by token", async () => {
    const { guestId, token } = await phone("Alice");
    const again = await h.client();
    const reply = okOf(JoinResultSchema).parse(
      await again.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode: h.party.room.state.roomCode,
        screen: "phone",
        guestToken: token,
      })
    );
    expect(reply).toMatchObject({
      ok: true,
      data: { guestId, guestToken: null },
    });
  });

  it("answers time-sync before join but nothing else", async () => {
    const c = await h.client();
    const sync = okOf(TimeSyncResultSchema).parse(
      await c.call("time-sync", { clientSentAt: 42 })
    );
    expect(sync).toEqual({
      ok: true,
      data: { clientSentAt: 42, serverNow: h.clock.t },
    });
    expect(await c.call("resync")).toMatchObject({ code: "NOT_JOINED" });
  });

  it("emits 'error' when the client sends no ack", async () => {
    const c = await h.client();
    c.socket.emit("add-song", { actionId: actionId(), trackId: SHORT.id });
    await new Promise(r => setTimeout(r, 30));
    expect(c.errors).toEqual([
      { code: "NOT_JOINED", message: "Join the party first" },
    ]);
  });
});

describe("queueing over the wire", () => {
  it("adds once per actionId and pushes snapshots to everyone", async () => {
    const screen = await tv();
    const { c } = await phone("Alice");
    const id = actionId();
    const first = okOf(AddSongResultSchema).parse(
      await c.call("add-song", { actionId: id, trackId: SHORT.id })
    );
    const retry = await c.call("add-song", { actionId: id, trackId: SHORT.id });
    expect(retry).toEqual(first);
    expect(h.party.room.state.queue).toHaveLength(1);
    const snap = await screen.waitFor(s => s.phase.phase === "bumper");
    expect(snap.currentItem?.track.id).toBe(SHORT.id);
  });

  it("redacts the hidden window per phone", async () => {
    const screen = await tv();
    await phone("Host"); // the first guest becomes host and sees everything
    const phones = [await phone("Cy"), await phone("Amy"), await phone("Bo")];
    for (let round = 0; round < 3; round++) {
      for (const p of phones)
        await p.c.call("add-song", { actionId: actionId(), trackId: SHORT.id });
    }
    // 9 songs: 1 on stage, 8 pending, so 3 are past the window.
    const full = await screen.waitFor(
      s => s.queue.scope === "full" && s.queue.items.length === 8
    );
    if (full.queue.scope !== "full") throw new Error("scope");
    const hidden = full.queue.items.slice(5);
    for (const { c, guestId } of phones) {
      const view = await c.waitFor(
        s => s.queue.scope === "guest" && s.queue.total === 8
      );
      if (view.queue.scope !== "guest") throw new Error("scope");
      expect(view.queue.upcoming.map(i => i.id)).toEqual(
        full.queue.items.slice(0, 5).map(i => i.id)
      );
      const mine = hidden.filter(i => i.guestId === guestId);
      expect(view.queue.mine.map(m => m.item.id)).toEqual(mine.map(i => i.id));
      const others = hidden.filter(i => i.guestId !== guestId);
      for (const item of others)
        expect(JSON.stringify(view)).not.toContain(item.id);
      expect(view.queue.later.reduce((n, s) => n + s.songs, 0)).toBe(
        others.length
      );
    }
  });

  it("versions only ever increase, and resync returns the latest", async () => {
    const { c } = await phone("Alice");
    await c.call("add-song", { actionId: actionId(), trackId: SHORT.id });
    await c.waitFor(s => s.phase.phase === "bumper");
    const versions = c.snapshots.map(s => s.version);
    expect([...versions].sort((a, b) => a - b)).toEqual(versions);
    expect(new Set(versions).size).toBe(versions.length);
    const resync = okOf(RoomSnapshotSchema).parse(await c.call("resync"));
    expect(resync.ok && resync.data.version).toBe(
      versions[versions.length - 1]
    );
  });

  it("refuses guest-only actions from the TV", async () => {
    const screen = await tv();
    expect(
      await screen.call("add-song", { actionId: actionId(), trackId: SHORT.id })
    ).toMatchObject({ code: "NOT_JOINED" });
    expect(
      await screen.call("update-profile", { actionId: actionId(), name: "X" })
    ).toMatchObject({ code: "NOT_JOINED" });
  });

  it("renames, removes, and holds vote-skip and cheer for PR 4", async () => {
    const { c } = await phone("Alice");
    expect(
      NullAck.parse(
        await c.call("update-profile", { actionId: actionId(), name: "Ally" })
      ).ok
    ).toBe(true);
    await c.call("add-song", { actionId: actionId(), trackId: SHORT.id });
    const second = await c.call("add-song", {
      actionId: actionId(),
      trackId: SHORT.id,
    });
    expect(
      await c.call("remove-song", {
        actionId: actionId(),
        queueItemId: second.data.queueItemId,
      })
    ).toEqual({ ok: true, data: null });
    expect(
      await c.call("vote-skip", {
        actionId: actionId(),
        queueItemId: second.data.queueItemId,
      })
    ).toMatchObject({ code: "VOTING_CLOSED" });
    c.socket.emit("cheer", { counts: { "🔥": 3 } });
    await new Promise(r => setTimeout(r, 20));
    expect(c.errors).toEqual([]);
  });
});

describe("host rights", () => {
  it("gates host-only events and grants them via PIN", async () => {
    const admin = await h.client();
    await admin.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: h.party.room.state.roomCode,
      screen: "admin",
    });
    const { c: alice } = await phone("Alice");
    await alice.call("add-song", { actionId: actionId(), trackId: LONG.id });
    const b = await alice.call("add-song", {
      actionId: actionId(),
      trackId: SHORT.id,
    });
    expect(await admin.call("skip", { actionId: actionId() })).toMatchObject({
      code: "NOT_HOST",
    });
    expect(
      (await admin.waitFor(s => s.rules.pinSet === false)).queue.scope
    ).toBe("guest");

    expect(await admin.call("host-unlock", { pin: "1234" })).toMatchObject({
      code: "PIN_NOT_SET",
    });
    const set = okOf(HostUnlockResultSchema).parse(
      await admin.call("set-pin", { pin: "1234" })
    );
    if (!set.ok) throw new Error();
    const hostView = await admin.waitFor(s => s.you.isHost);
    expect(hostView.queue.scope).toBe("full");
    expect(hostView.rules.pinSet).toBe(true);

    expect(
      await admin.call("move-song", {
        actionId: actionId(),
        queueItemId: b.data.queueItemId,
        beforeId: null,
      })
    ).toEqual({ ok: true, data: null });
    expect(
      await admin.call("playback", {
        actionId: actionId(),
        action: "volume",
        volume: 0.5,
      })
    ).toEqual({ ok: true, data: null });
    expect(await admin.call("skip", { actionId: actionId() })).toEqual({
      ok: true,
      data: null,
    });

    // A second device signs in with the PIN, or rejoins with the token.
    const other = await h.client();
    const joined = await other.call("join", {
      contractVersion: CONTRACT_VERSION,
      screen: "admin",
      hostToken: set.data.hostToken,
    });
    expect(joined.data.isHost).toBe(true);
    expect(await other.call("host-unlock", { pin: "0000" })).toMatchObject({
      code: "BAD_PIN",
    });
    expect((await other.call("host-unlock", { pin: "1234" })).ok).toBe(true);
  });

  it("only the main TV reports playback; a host can promote a mirror", async () => {
    const main = await tv();
    const mirror = await tv();
    expect(mirror.latest().you.tvRole).toBe("mirror");
    const { c: alice } = await phone("Alice");
    await alice.call("add-song", { actionId: actionId(), trackId: SHORT.id });
    h.clock.advance(15_000);
    const queueItemId = h.party.room.state.phase.currentItemId;
    expect(
      await mirror.call("playback-report", {
        kind: "progress",
        queueItemId,
        positionSec: 0,
      })
    ).toMatchObject({ code: "NOT_MAIN_TV" });
    expect(
      await main.call("playback-report", {
        kind: "progress",
        queueItemId,
        positionSec: 0,
      })
    ).toEqual({ ok: true, data: null });
    expect(
      await mirror.call("tv-claim", { actionId: actionId() })
    ).toMatchObject({ code: "NOT_HOST" });

    const grant = await mirror.call("set-pin", { pin: "4321" });
    expect(grant.ok).toBe(true);
    expect(await mirror.call("tv-claim", { actionId: actionId() })).toEqual({
      ok: true,
      data: null,
    });
    expect(
      (await mirror.waitFor(s => s.you.tvRole === "main")).you.isHost
    ).toBe(true);
    expect(
      (await main.waitFor(s => s.you.tvRole === "mirror")).you.tvRole
    ).toBe("mirror");
    expect(
      await alice.call("tv-claim", { actionId: actionId() })
    ).toMatchObject({ code: "NOT_HOST" });
  });

  it("promotes a mirror after the main TV's grace; its reports then count", async () => {
    const main = await tv();
    const mirror = await tv();
    const { c: alice } = await phone("Alice");
    await alice.call("add-song", { actionId: actionId(), trackId: SHORT.id });
    h.clock.advance(15_000);
    const queueItemId = h.party.room.state.phase.currentItemId;
    main.socket.disconnect();
    await mirror.waitFor(() => h.party.room.tv.main === null);
    h.clock.advance(30_000);
    expect(
      (await mirror.waitFor(s => s.you.tvRole === "main")).you.tvRole
    ).toBe("main");
    expect(
      await mirror.call("playback-report", {
        kind: "error",
        queueItemId,
        message: "The video's owner blocks playing it here",
      })
    ).toEqual({ ok: true, data: null });
    expect(h.party.room.state.phase.currentItemId).not.toBe(queueItemId);
  });

  it("refuses tv-claim from a host that isn't a TV", async () => {
    const admin = await h.client();
    await admin.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: h.party.room.state.roomCode,
      screen: "admin",
    });
    await admin.call("set-pin", { pin: "1234" });
    expect(
      await admin.call("tv-claim", { actionId: actionId() })
    ).toMatchObject({ code: "INVALID_PAYLOAD" });
  });
});

describe("presence", () => {
  it("shows a guest offline once their phone disconnects", async () => {
    const screen = await tv();
    const { c, guestId } = await phone("Alice");
    await screen.waitFor(s => s.guests.some(g => g.id === guestId && g.online));
    c.socket.close();
    const snap = await screen.waitFor(s =>
      s.guests.some(g => g.id === guestId && !g.online)
    );
    expect(snap.guests).toHaveLength(1);
  });

  it("rejoining on the same socket swaps identities cleanly", async () => {
    const { c, guestId } = await phone("Alice");
    await c.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: h.party.room.state.roomCode,
      screen: "tv",
    });
    const snap = await c.waitFor(s => s.you.screen === "tv");
    expect(snap.guests.find(g => g.id === guestId)?.online).toBe(false);
    expect(snap.you.tvRole).toBe("main");
  });
});

describe("per-socket rate limit", () => {
  it("refuses a burst past the bucket, then lets events through as it refills", async () => {
    const c = await h.client();
    const burst = await Promise.all(
      Array.from({ length: PARTY_RULES.socketEventBurst + 5 }, () =>
        c.call("time-sync", { clientSentAt: 1 })
      )
    );
    const limited = burst.filter(r => r.code === "RATE_LIMITED");
    expect(limited).toHaveLength(5);
    h.clock.advance(PARTY_RULES.socketEventRefillMs);
    expect(await c.call("time-sync", { clientSentAt: 1 })).toMatchObject({
      ok: true,
    });
    // Each socket has its own bucket.
    const other = await h.client();
    expect(await other.call("time-sync", { clientSentAt: 1 })).toMatchObject({
      ok: true,
    });
  });

  it("drops unacked events silently and disconnects a socket that keeps flooding", async () => {
    const c = await h.client();
    const closed = new Promise<string>(resolve =>
      c.socket.on("disconnect", reason => resolve(reason))
    );
    const total = PARTY_RULES.socketEventBurst + PARTY_RULES.socketAbuseLimit;
    for (let i = 0; i < total; i++) c.socket.emit("cheer", { counts: {} });
    expect(await closed).toBe("io server disconnect");
    // Refusals were silent; only the in-budget invalid batches were reported.
    expect(
      c.errors.every(e => (e as { code: string }).code !== "RATE_LIMITED")
    ).toBe(true);
  });
});

describe("runSafely", () => {
  it("turns a thrown handler into an INTERNAL reply", () => {
    const original = console.error;
    console.error = () => {};
    expect(
      runSafely(() => {
        throw new Error("boom");
      })
    ).toMatchObject({ ok: false, code: "INTERNAL" });
    console.error = original;
  });
});
