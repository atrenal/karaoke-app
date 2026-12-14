// @vitest-environment node
// The soundboard: guests play short sounds on the TV while the host has it on.
import { afterEach, describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  SOUNDBOARD_RULES,
  type SoundEvent,
} from "@karaoke/shared";
import { loadRoom } from "../../packages/server/src/store/load.ts";
import { setSoundboard } from "../../packages/server/src/room/soundboard.ts";
import { guest, makeRoom } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

function board() {
  const made = makeRoom();
  const sounds: SoundEvent[] = [];
  made.room.soundboard.onSound(s => sounds.push(s));
  return { ...made, sounds };
}

describe("soundboard", () => {
  it("is off by default and remembered for the room", () => {
    const { db, room } = makeRoom();
    expect(room.state.soundboard).toBe(false);
    expect(setSoundboard(room, true)).toEqual({ ok: true, data: null });
    expect(loadRoom(db).meta.soundboard).toBe(true);
    setSoundboard(room, false);
    expect(loadRoom(db).meta.soundboard).toBe(false);
  });

  it("keeps a gap between any two sounds in the room", () => {
    const { room, clock, sounds } = board();
    const [alice, bob] = ["Alice", "Bob"].map(n => guest(room, n));
    expect(room.soundboard.play(alice, "airhorn")).toBe(true);
    expect(room.soundboard.play(bob, "applause")).toBe(false);
    clock.advance(SOUNDBOARD_RULES.roomGapMs);
    expect(room.soundboard.play(bob, "applause")).toBe(true);
    expect(sounds).toEqual([
      { seq: 1, sound: "airhorn", guestId: alice },
      { seq: 2, sound: "applause", guestId: bob },
    ]);
  });

  it("limits each guest to a small bucket that refills slowly", () => {
    const { room, clock } = board();
    const alice = guest(room, "Alice");
    const tries = Array.from({ length: 3 }, () => {
      const played = room.soundboard.play(alice, "drumroll");
      clock.advance(SOUNDBOARD_RULES.roomGapMs);
      return played;
    });
    expect(tries).toEqual([true, true, false]);
    clock.advance(SOUNDBOARD_RULES.guestRefillMs);
    expect(room.soundboard.play(alice, "rimshot")).toBe(true);
  });
});

describe("soundboard over the socket", () => {
  let h: Harness;
  afterEach(async () => h.close());

  it("is switched by the host and plays guests' sounds on the TV", async () => {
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
    const admin = await join("admin");
    await admin.call("set-pin", { pin: "1234" });
    const alice = await join("phone", "Alice");
    const tv = await join("tv");
    const heard: SoundEvent[] = [];
    tv.socket.on("sound", s => heard.push(s));
    expect(alice.latest().rules.soundboard).toBe(false);

    alice.socket.emit("play-sound", { sound: "airhorn" });
    expect(
      await alice.call("set-soundboard", {
        actionId: actionId(),
        enabled: true,
      })
    ).toMatchObject({ code: "NOT_HOST" });
    expect(
      await admin.call("set-soundboard", {
        actionId: actionId(),
        enabled: true,
      })
    ).toEqual({ ok: true, data: null });
    await alice.waitFor(s => s.rules.soundboard);

    alice.socket.emit("play-sound", { sound: "applause" });
    // The TV itself has no guest, so its sounds are dropped.
    tv.socket.emit("play-sound", { sound: "rimshot" });
    await alice.call("resync");
    await tv.call("resync");
    expect(heard).toEqual([
      { seq: 1, sound: "applause", guestId: alice.latest().you.guestId },
    ]);
  });
});
