// @vitest-environment node
// Host settings for the whole party (#97, #100, #105): no default song limit, the
// gap between songs, and ending the party.
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import {
  endParty,
  setDurations,
} from "../../packages/server/src/room/party-commands.ts";
import { joinGuest } from "../../packages/server/src/room/guests.ts";
import { loadRoom } from "../../packages/server/src/store/repo.ts";
import { makeRoom, guest, SHORT } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

describe("per-singer limit", () => {
  it("0 means no limit", () => {
    const { room } = makeRoom({ perSingerLimit: 0 });
    const alice = guest(room, "Alice");
    for (let i = 0; i < 8; i++) {
      expect(addSong(room, alice, SHORT.id).ok).toBe(true);
    }
  });

  it("a set limit still caps", () => {
    const { room } = makeRoom({ perSingerLimit: 1 });
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    expect(addSong(room, alice, SHORT.id)).toMatchObject({
      code: "SONG_LIMIT_REACHED",
    });
  });
});

describe("set-durations", () => {
  it("applies from the next phase and skips a phase set to 0", () => {
    const { room, clock } = makeRoom();
    const alice = guest(room, "Alice");
    setDurations(room, { bumperMs: 0, scoreMs: 0 });
    addSong(room, alice, SHORT.id);
    addSong(room, alice, SHORT.id);
    expect(room.state.phase.phase).toBe("song");
    clock.advance(30_000);
    // Scored, no score screen: straight into the next song.
    expect(room.state.lastScore?.guestId).toBe(alice);
    expect(room.state.phase.phase).toBe("song");
  });

  it("uses the new lengths and goes back to the default on null", () => {
    const { room, clock } = makeRoom();
    const alice = guest(room, "Alice");
    setDurations(room, { bumperMs: 3_000, scoreMs: null });
    addSong(room, alice, SHORT.id);
    expect(room.state.phase.endsAt).toBe(clock.t + 3_000);
    clock.advance(3_000 + 30_000);
    expect(room.state.phase).toMatchObject({
      phase: "score",
      endsAt: clock.t + 15_000,
    });
    setDurations(room, { bumperMs: null, scoreMs: null });
    expect(room.state.durations).toEqual({ bumperMs: 15_000, scoreMs: 15_000 });
  });

  it("survives a restart", () => {
    const first = makeRoom();
    setDurations(first.room, { bumperMs: 2_000, scoreMs: 0 });
    first.room.dispose();
    const second = makeRoom({ db: first.db });
    expect(second.room.state.durations).toEqual({
      bumperMs: 2_000,
      scoreMs: 0,
    });
  });
});

describe("end-party", () => {
  it("empties the queue, forgets guests and keeps history", () => {
    const { room, db, clock } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    clock.advance(15_000 + 30_000);
    addSong(room, alice, SHORT.id);
    const code = room.state.roomCode;
    expect(endParty(room, false)).toEqual({
      ok: true,
      data: { roomCode: code },
    });
    expect(room.state.phase.phase).toBe("lobby");
    expect(room.state.queue).toEqual([]);
    expect(room.state.guests.size).toBe(0);
    expect(room.state.lastScore).toBeNull();
    expect(loadRoom(db).meta.lastScore).toBeNull();
    expect(loadRoom(db).guests).toEqual([]);
    const history = db.prepare("SELECT COUNT(*) AS n FROM history").get();
    expect(history).toEqual({ n: 1 });
    // A returning phone is a stranger now.
    expect(joinGuest(room, { guestToken: "t".repeat(40) })).toMatchObject({
      code: "UNKNOWN_GUEST",
    });
  });

  it("can replace the room code, unless ROOM_CODE pins it", () => {
    const { room } = makeRoom();
    const before = room.state.roomCode;
    const reply = endParty(room, true);
    expect(reply.ok && reply.data.roomCode).toMatch(/^[A-HJ-NP-Z]{4}$/);
    room.state.roomCode = before;
    (room.deps as { roomCode?: string }).roomCode = "ABCD";
    expect(endParty(room, true)).toMatchObject({ code: "INVALID_PAYLOAD" });
  });
});

describe("over the socket", () => {
  let h: Harness;
  afterEach(async () => h.close());

  it("is host only, and sends phones to the party's-over screen", async () => {
    h = await startHarness();
    const roomCode = h.party.room.state.roomCode;
    // The first guest becomes host (#107); Alice is the second.
    await (
      await h.client()
    ).call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode,
      screen: "phone",
      name: "First",
    });
    const phone = await h.client();
    await phone.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode,
      screen: "phone",
      name: "Alice",
    });
    const ended = new Promise(r => phone.socket.once("party-ended", r));
    expect(
      await phone.call("end-party", {
        actionId: actionId(),
        newRoomCode: false,
      })
    ).toMatchObject({ code: "NOT_HOST" });

    const admin = await h.client();
    await admin.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode,
      screen: "admin",
    });
    await admin.call("set-pin", { pin: "1234" });
    expect(
      await admin.call("set-durations", {
        actionId: actionId(),
        bumperMs: 5_000,
        scoreMs: 0,
      })
    ).toEqual({ ok: true, data: null });
    await admin.waitFor(s => s.durations.bumperMs === 5_000);
    expect(
      (
        await admin.call("set-durations", {
          actionId: actionId(),
          bumperMs: 31_000,
          scoreMs: 0,
        })
      ).code
    ).toBe("INVALID_PAYLOAD");

    const reply = await admin.call("end-party", {
      actionId: actionId(),
      newRoomCode: true,
    });
    expect(reply.ok).toBe(true);
    await ended;
    const snap = await admin.waitFor(s => s.roomCode === reply.data.roomCode);
    expect(snap.guests).toEqual([]);
    // The phones were sent home before the broadcast: they never see the new code.
    await new Promise(r => setTimeout(r, 20));
    expect(phone.snapshots.length).toBeGreaterThan(0);
    expect(phone.snapshots.map(s => s.roomCode)).not.toContain(
      reply.data.roomCode
    );
    expect(await phone.call("resync", {})).toMatchObject({
      code: "NOT_JOINED",
    });
  });
});
