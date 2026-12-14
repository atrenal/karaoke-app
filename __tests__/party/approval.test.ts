// @vitest-environment node
// Song approval (#106): while the host requires it, guests' songs wait for the
// host to approve them before they join the queue.
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import {
  approveSong,
  setApproval,
} from "../../packages/server/src/room/approval.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import {
  addSong,
  removeSong,
} from "../../packages/server/src/room/queue-commands.ts";
import { makeRoom, guest, SHORT } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

function requestedRoom(options: Parameters<typeof makeRoom>[0] = {}) {
  const made = makeRoom(options);
  setApproval(made.room, true);
  return { ...made, alice: guest(made.room, "Alice") };
}

describe("song approval", () => {
  it("holds a guest's song until the host approves it", () => {
    const { room, alice } = requestedRoom();
    const reply = addSong(room, alice, SHORT.id);
    expect(reply).toMatchObject({
      ok: true,
      data: { awaitingApproval: true, position: null, etaAt: null },
    });
    expect(room.state.queue).toEqual([]);
    expect(room.state.phase.phase).toBe("lobby");

    const id = reply.ok ? reply.data.queueItemId : "";
    expect(approveSong(room, id)).toEqual({ ok: true, data: null });
    expect(room.state.requests).toEqual([]);
    expect(room.state.phase.phase).toBe("bumper");
    expect(room.current()?.id).toBe(id);
    expect(approveSong(room, id)).toMatchObject({ code: "ITEM_NOT_FOUND" });
  });

  it("lets the host's own songs through", () => {
    const { room, alice } = requestedRoom();
    expect(addSong(room, alice, SHORT.id, true)).toMatchObject({
      data: { awaitingApproval: false, position: 1 },
    });
    expect(room.state.requests).toEqual([]);
  });

  it("rejects by removing, by the host or the song's owner only", () => {
    const { room, alice } = requestedRoom();
    const bob = guest(room, "Bob");
    const first = addSong(room, alice, SHORT.id);
    const second = addSong(room, alice, SHORT.id);
    const [a, b] = [first, second].map(r => (r.ok ? r.data.queueItemId : ""));
    expect(removeSong(room, { guestId: bob, isHost: false }, a)).toMatchObject({
      code: "NOT_YOUR_SONG",
    });
    expect(removeSong(room, { guestId: null, isHost: true }, a).ok).toBe(true);
    expect(removeSong(room, { guestId: alice, isHost: false }, b).ok).toBe(
      true
    );
    expect(room.state.requests).toEqual([]);
  });

  it("counts requests toward the per-singer limit", () => {
    const { room, alice } = requestedRoom({ perSingerLimit: 1 });
    addSong(room, alice, SHORT.id);
    expect(addSong(room, alice, SHORT.id)).toMatchObject({
      code: "SONG_LIMIT_REACHED",
    });
  });

  it("queues every waiting request, oldest first, when turned off", () => {
    const { room, alice } = requestedRoom();
    const bob = guest(room, "Bob");
    addSong(room, alice, SHORT.id);
    addSong(room, bob, SHORT.id);
    expect(setApproval(room, false).ok).toBe(true);
    expect(room.state.requests).toEqual([]);
    expect(room.state.queue.map(i => i.guestId)).toEqual([alice, bob]);
    expect(room.state.phase.phase).toBe("bumper");
  });

  it("survives a restart, and end-party clears it", () => {
    const first = requestedRoom();
    addSong(first.room, first.alice, SHORT.id);
    first.room.dispose();
    const second = makeRoom({ db: first.db });
    expect(second.room.state.approvalRequired).toBe(true);
    expect(second.room.state.requests).toHaveLength(1);
    endParty(second.room, false);
    expect(second.room.state.requests).toEqual([]);
    second.room.dispose();
    expect(makeRoom({ db: first.db }).room.state.requests).toEqual([]);
  });
});

describe("song approval over the socket", () => {
  let h: Harness;
  afterEach(async () => h.close());

  it("is host only, and phones see only their own requests", async () => {
    h = await startHarness();
    const roomCode = h.party.room.state.roomCode;
    const join = (screen: string, name?: string) =>
      h.client().then(async c => {
        await c.call("join", {
          contractVersion: CONTRACT_VERSION,
          roomCode,
          screen,
          name,
        });
        return c;
      });
    const alice = await join("phone", "Alice");
    const bob = await join("phone", "Bob");
    const tv = await join("tv");
    const admin = await join("admin");
    await admin.call("set-pin", { pin: "1234" });

    expect(
      await alice.call("set-approval", { actionId: actionId(), required: true })
    ).toMatchObject({ code: "NOT_HOST" });
    expect(
      await admin.call("set-approval", { actionId: actionId(), required: true })
    ).toEqual({ ok: true, data: null });
    await alice.waitFor(s => s.rules.approvalRequired);

    const reply = await alice.call("add-song", {
      actionId: actionId(),
      trackId: SHORT.id,
    });
    expect(reply.data.awaitingApproval).toBe(true);
    const id = reply.data.queueItemId;
    await admin.waitFor(s => s.requests.some(r => r.id === id));
    await alice.waitFor(s => s.requests.some(r => r.id === id));
    expect(bob.latest().requests).toEqual([]);
    expect(tv.latest().requests).toEqual([]);

    expect(
      await bob.call("approve-song", { actionId: actionId(), queueItemId: id })
    ).toMatchObject({ code: "NOT_HOST" });
    expect(
      await admin.call("approve-song", {
        actionId: actionId(),
        queueItemId: id,
      })
    ).toEqual({ ok: true, data: null });
    const live = await alice.waitFor(s => s.currentItem?.id === id);
    expect(live.requests).toEqual([]);
  });
});
