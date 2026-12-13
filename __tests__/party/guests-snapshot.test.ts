// @vitest-environment node
import { describe, expect, it } from "vitest";
import { RoomSnapshotSchema } from "@karaoke/shared";
import {
  guestConnected,
  guestDisconnected,
  isOnline,
  joinGuest,
  updateProfile,
} from "../../packages/server/src/room/guests.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import {
  buildSnapshot,
  guestQueueView,
} from "../../packages/server/src/room/snapshot.ts";
import { makeRoom, guest, SHORT } from "./helpers.ts";

describe("guests", () => {
  it("registers, then resumes with the token, which is stored only as a hash", () => {
    const { room, db } = makeRoom();
    const first = joinGuest(room, { name: "Alice", avatarEmoji: "🦄" });
    if (!first.ok || !first.data.guestToken) throw new Error("setup");
    expect(first.data.guest).toMatchObject({
      name: "Alice",
      avatarEmoji: "🦄",
      color: "#9333ea",
    });
    const again = joinGuest(room, {
      guestToken: first.data.guestToken,
      name: "Ignored",
    });
    expect(again).toMatchObject({
      ok: true,
      data: {
        guestToken: null,
        guest: { id: first.data.guest.id, name: "Alice" },
      },
    });
    const stored = JSON.stringify(db.prepare("SELECT * FROM guests").all());
    expect(stored).not.toContain(first.data.guestToken);
  });

  it("assigns colors by join order and normalizes unknown avatars", () => {
    const { room } = makeRoom();
    guest(room, "A");
    const b = joinGuest(room, { name: "B", avatarEmoji: "💩" });
    expect(b.ok && b.data.guest).toMatchObject({
      color: "#2563eb",
      avatarEmoji: "🎤",
    });
  });

  it("asks for a name for unknown tokens or first joins", () => {
    const { room } = makeRoom();
    expect(joinGuest(room, { guestToken: "x".repeat(32) })).toMatchObject({
      code: "UNKNOWN_GUEST",
    });
    expect(joinGuest(room, {})).toMatchObject({ code: "INVALID_NAME" });
    expect(
      joinGuest(room, { guestToken: "x".repeat(32), name: "New" }).ok
    ).toBe(true);
  });

  it("renames carry onto queued songs", () => {
    const { room } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    expect(
      updateProfile(room, alice, { name: "Ally", avatarEmoji: "🐼" }).ok
    ).toBe(true);
    expect(room.state.queue[0].singer).toMatchObject({
      name: "Ally",
      avatarEmoji: "🐼",
    });
    expect(updateProfile(room, alice, {}).ok).toBe(true);
    expect(updateProfile(room, "g_nobody00", { name: "X" })).toMatchObject({
      code: "NOT_JOINED",
    });
  });

  it("tracks presence across several sockets", () => {
    const { room } = makeRoom();
    const alice = guest(room, "Alice");
    guestConnected(room, alice);
    guestConnected(room, alice);
    guestDisconnected(room, alice);
    expect(isOnline(room, alice)).toBe(true);
    guestDisconnected(room, alice);
    expect(isOnline(room, alice)).toBe(false);
    guestDisconnected(room, "g_ghost000");
  });
});

describe("snapshots", () => {
  function crowd() {
    const ctx = makeRoom({ perSingerLimit: 9 });
    const ids = ["Zoe", "Amy", "Bea", "Cy"].map(n => guest(ctx.room, n));
    const [zoe, amy, bea, cy] = ids;
    // Zoe goes on stage; 8 pending after her.
    for (const g of [zoe, zoe, zoe, amy, amy, bea, bea, cy, zoe])
      addSong(ctx.room, g, SHORT.id);
    return { ...ctx, zoe, amy, bea, cy };
  }

  it("shows phones the next 5, their own songs, and only names beyond", () => {
    const { room, cy, zoe } = crowd();
    const view = guestQueueView(room, cy);
    if (view.scope !== "guest") throw new Error("scope");
    expect(view.total).toBe(8);
    expect(view.upcoming).toHaveLength(5);
    expect(view.mine).toHaveLength(1);
    expect(view.mine[0]).toMatchObject({ position: expect.any(Number) });
    expect(view.mine[0].position).toBeGreaterThan(5);
    expect(view.later.map(s => s.name)).toEqual(
      [...view.later.map(s => s.name)].sort()
    );
    expect(JSON.stringify(view.later)).not.toContain("track");
    const hiddenIds = room.state.queue
      .slice(6)
      .filter(i => i.guestId !== cy)
      .map(i => i.id);
    expect(JSON.stringify(view)).not.toContain(hiddenIds[0]);
    void zoe;
  });

  it("gives the TV and hosts the full queue, and validates against the contract", () => {
    const { room, cy } = crowd();
    room.tv.joined("tv1");
    const tv = buildSnapshot(
      room,
      { clientId: "tv1", screen: "tv", guestId: null, isHost: false },
      7,
      false
    );
    expect(tv.queue).toMatchObject({ scope: "full" });
    expect(tv.you.tvRole).toBe("main");
    expect(tv.currentItem?.status).toBe("on-stage");
    const mirror = buildSnapshot(
      room,
      { clientId: "tv2", screen: "tv", guestId: null, isHost: false },
      7,
      false
    );
    expect(mirror.you.tvRole).toBe("mirror");
    const host = buildSnapshot(
      room,
      { clientId: "p", screen: "phone", guestId: cy, isHost: true },
      7,
      true
    );
    expect(host.queue.scope).toBe("full");
    const phone = buildSnapshot(
      room,
      { clientId: "p", screen: "phone", guestId: cy, isHost: false },
      7,
      true
    );
    for (const s of [tv, mirror, host, phone])
      expect(RoomSnapshotSchema.parse(s)).toBeTruthy();
    expect(phone.you).toEqual({
      guestId: cy,
      screen: "phone",
      isHost: false,
      tvRole: null,
    });
  });

  it("shows the scored song as current during the score phase only", () => {
    const { room, clock } = crowd();
    const view = () =>
      buildSnapshot(
        room,
        { clientId: "a", screen: "admin", guestId: null, isHost: false },
        1,
        false
      );
    clock.advance(15_000 + SHORT.durationSec * 1000);
    expect(view().phase.phase).toBe("score");
    expect(view().currentItem?.id).toBe(room.state.lastScore?.queueItemId);
    expect(view().queue.scope).toBe("guest");
  });
});
