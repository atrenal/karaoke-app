// @vitest-environment node
// Shout-outs: guests send a phrase for the singer and the TV shows it.
import { afterEach, describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  SHOUT_OUT_RULES,
  type ShoutOutEvent,
} from "@karaoke/shared";
import { ShoutOuts } from "../../packages/server/src/room/shout-outs.ts";
import { LONG } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

function shoutOuts() {
  const board = new ShoutOuts();
  const heard: ShoutOutEvent[] = [];
  board.onShoutOut(e => heard.push(e));
  return { board, heard };
}

describe("shout-outs", () => {
  it("keeps a short gap between any two in the room", () => {
    const { board, heard } = shoutOuts();
    expect(board.send("g_alice0001", "legend", 0)).toBe(true);
    expect(board.send("g_bob000001", "sing-it", 100)).toBe(false);
    expect(
      board.send("g_bob000001", "sing-it", SHOUT_OUT_RULES.roomGapMs)
    ).toBe(true);
    expect(heard).toEqual([
      { seq: 1, shout: "legend", guestId: "g_alice0001" },
      { seq: 2, shout: "sing-it", guestId: "g_bob000001" },
    ]);
  });

  it("limits each guest to a small bucket that refills", () => {
    const { board } = shoutOuts();
    const gap = SHOUT_OUT_RULES.roomGapMs;
    const tries = [0, gap, gap * 2].map(t =>
      board.send("g_alice0001", "louder", t)
    );
    expect(tries).toEqual([true, true, false]);
    expect(
      board.send(
        "g_alice0001",
        "louder",
        gap * 2 + SHOUT_OUT_RULES.guestRefillMs
      )
    ).toBe(true);
  });

  it("stops telling a listener once it unsubscribes", () => {
    const board = new ShoutOuts();
    const heard: ShoutOutEvent[] = [];
    const off = board.onShoutOut(e => heard.push(e));
    off();
    board.send("g_alice0001", "encore", 0);
    expect(heard).toEqual([]);
  });
});

describe("shout-outs over the socket", () => {
  let h: Harness;
  afterEach(async () => h.close());

  it("shows guests' shout-outs during a song, but not the singer's or the TV's", async () => {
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
    const heard: ShoutOutEvent[] = [];
    tv.socket.on("shout-out", e => heard.push(e));
    // No song on stage yet: dropped.
    bob.socket.emit("shout-out", { shout: "louder" });
    await bob.call("resync");
    await alice.call("add-song", { actionId: actionId(), trackId: LONG.id });
    h.clock.advance(15_000);
    await bob.waitFor(s => s.phase.phase === "song");
    bob.socket.emit("shout-out", { shout: "got-this" });
    // The singer, a screen with no guest, and a made-up shout-out: all dropped.
    alice.socket.emit("shout-out", { shout: "sing-it" });
    tv.socket.emit("shout-out", { shout: "legend" });
    bob.socket.emit("shout-out", { shout: "boo" });
    await bob.call("resync");
    await alice.call("resync");
    await tv.call("resync");
    expect(heard).toEqual([
      { seq: 1, shout: "got-this", guestId: bob.latest().you.guestId },
    ]);
  });
});
