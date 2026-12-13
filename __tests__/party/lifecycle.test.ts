// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  addSong,
  moveSong,
  removeSong,
  etaAt,
} from "../../packages/server/src/room/queue-commands.ts";
import { hostSkip, playback } from "../../packages/server/src/room/playback.ts";
import { makeRoom, guest, SHORT, LONG } from "./helpers.ts";

const act = (n: number) => `act_${String(n).padStart(8, "0")}`;

function setup(perSingerLimit = 3) {
  const ctx = makeRoom({ perSingerLimit });
  const alice = guest(ctx.room, "Alice");
  const bob = guest(ctx.room, "Bob");
  return { ...ctx, alice, bob };
}

describe("phase lifecycle", () => {
  it("starts in the lobby with a fresh room code", () => {
    const { room } = setup();
    expect(room.state.phase.phase).toBe("lobby");
    expect(room.state.roomCode).toMatch(/^[A-HJ-NP-Z]{4}$/);
  });

  it("runs lobby → bumper → song → score → next bumper → … → lobby", () => {
    const { room, clock, alice, bob } = setup();
    const first = addSong(room, alice, SHORT.id);
    expect(first).toMatchObject({
      ok: true,
      data: { position: 1, etaAt: clock.t + 15_000 },
    });
    expect(room.state.phase).toMatchObject({
      phase: "bumper",
      endsAt: clock.t + 15_000,
    });
    addSong(room, bob, SHORT.id);

    clock.advance(15_000);
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.phase.endsAt).toBe(clock.t + 30_000);

    clock.advance(30_000);
    expect(room.state.phase.phase).toBe("score");
    expect(room.state.lastScore?.guestId).toBe(alice);
    expect(room.state.scoresVersion).toBe(1);
    expect(room.scoredItem?.track.id).toBe(SHORT.id);

    clock.advance(15_000);
    expect(room.state.phase.phase).toBe("bumper");
    expect(room.current()?.guestId).toBe(bob);

    clock.advance(15_000 + 30_000 + 15_000);
    expect(room.state.phase.phase).toBe("lobby");
    expect(room.state.queue).toHaveLength(0);
    expect(clock.pending()).toBe(0);
  });

  it("estimates when each pending song starts", () => {
    const { room, clock, alice, bob } = setup();
    addSong(room, alice, LONG.id);
    const second = addSong(room, bob, SHORT.id);
    // bumper left + song + score, then this song's bumper
    expect(second.ok && second.data.etaAt).toBe(
      clock.t + (15 + LONG.durationSec + 15 + 15) * 1000
    );
    clock.advance(15_000 + 10_000);
    expect(etaAt(room, 0)).toBe(
      clock.t + (LONG.durationSec - 10 + 15 + 15) * 1000
    );
    clock.advance((LONG.durationSec - 10) * 1000 + 5_000);
    expect(room.state.phase.phase).toBe("score");
    expect(etaAt(room, 0)).toBe(clock.t + (10 + 15) * 1000);
  });
  it("has no ETA while paused or stopped", () => {
    const { room, clock, alice, bob } = setup();
    addSong(room, alice, LONG.id);
    clock.advance(15_000);
    const pause = { actionId: act(1), action: "pause" } as const;
    expect(playback(room, pause).ok).toBe(true);
    const queued = addSong(room, bob, SHORT.id);
    expect(queued).toMatchObject({
      ok: true,
      data: { position: 1, etaAt: null },
    });
    expect(etaAt(room, 0)).toBeNull();
    playback(room, { actionId: act(2), action: "stop" });
    expect(etaAt(room, 0)).toBeNull();
    playback(room, { actionId: act(3), action: "play" });
    expect(etaAt(room, 1)).toBeGreaterThan(clock.t);
  });
});

describe("queue rules", () => {
  it("enforces the per-singer limit across pending and on-stage songs", () => {
    const { room, alice } = setup(2);
    expect(addSong(room, alice, SHORT.id).ok).toBe(true);
    expect(addSong(room, alice, SHORT.id).ok).toBe(true);
    expect(addSong(room, alice, SHORT.id)).toMatchObject({
      ok: false,
      code: "SONG_LIMIT_REACHED",
    });
  });

  it("rejects unknown tracks and guests", () => {
    const { room, alice } = setup();
    expect(addSong(room, alice, "mock:nope")).toMatchObject({
      code: "TRACK_NOT_FOUND",
    });
    expect(addSong(room, "g_nobody00", SHORT.id)).toMatchObject({
      code: "NOT_JOINED",
    });
  });

  it("lets owners and hosts remove pending songs, never the one on stage", () => {
    const { room, alice, bob } = setup();
    const onStage = addSong(room, alice, SHORT.id);
    const pending = addSong(room, alice, SHORT.id);
    if (!onStage.ok || !pending.ok) throw new Error("setup");
    const anon = { guestId: bob, isHost: false };
    expect(removeSong(room, anon, onStage.data.queueItemId)).toMatchObject({
      code: "ALREADY_ON_STAGE",
    });
    expect(removeSong(room, anon, pending.data.queueItemId)).toMatchObject({
      code: "NOT_YOUR_SONG",
    });
    expect(removeSong(room, anon, "q_missing0")).toMatchObject({
      code: "ITEM_NOT_FOUND",
    });
    expect(
      removeSong(
        room,
        { guestId: null, isHost: true },
        pending.data.queueItemId
      ).ok
    ).toBe(true);
    expect(room.state.queue).toHaveLength(1);
  });

  it("returns to the lobby when the last song is removed while stopped", () => {
    const { room, alice, bob } = setup();
    addSong(room, alice, SHORT.id);
    playback(room, { actionId: act(1), action: "stop" });
    const id = room.state.queue[0].id;
    expect(removeSong(room, { guestId: alice, isHost: false }, id).ok).toBe(
      true
    );
    expect(room.state.phase.phase).toBe("lobby");
    void bob;
  });

  it("moves pending songs by id", () => {
    const { room, alice, bob } = setup();
    addSong(room, alice, SHORT.id);
    const a2 = addSong(room, alice, SHORT.id);
    const b1 = addSong(room, bob, SHORT.id);
    if (!a2.ok || !b1.ok) throw new Error("setup");
    // Alice's second song was already shown as coming soon, so Bob queues behind it.
    expect(room.state.queue.map(i => i.guestId)).toEqual([alice, alice, bob]);
    expect(moveSong(room, b1.data.queueItemId, a2.data.queueItemId).ok).toBe(
      true
    );
    expect(room.state.queue.map(i => i.guestId)).toEqual([alice, bob, alice]);
    expect(moveSong(room, room.state.queue[0].id, null)).toMatchObject({
      code: "ALREADY_ON_STAGE",
    });
    expect(moveSong(room, "q_missing0", null)).toMatchObject({
      code: "ITEM_NOT_FOUND",
    });
  });
});
