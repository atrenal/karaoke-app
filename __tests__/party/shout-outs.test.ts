// @vitest-environment node
// Shout-outs: guests send a phrase for the singer and the TV shows it.
import { afterEach, describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  SHOUT_OUT_RULES,
  type ShoutOutEvent,
} from "@karaoke/shared";
import { ShoutOuts } from "../../packages/server/src/room/shout-outs.ts";
import { startHarness, type Harness } from "./socket-harness.ts";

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

  it("shows guests' shout-outs on the TV and drops the TV's own", async () => {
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
    const tv = await join("tv");
    const heard: ShoutOutEvent[] = [];
    tv.socket.on("shout-out", e => heard.push(e));
    alice.socket.emit("shout-out", { shout: "got-this" });
    // Not a guest, and not a shout-out: both dropped silently.
    tv.socket.emit("shout-out", { shout: "legend" });
    alice.socket.emit("shout-out", { shout: "boo" });
    await alice.call("resync");
    await tv.call("resync");
    expect(heard).toEqual([
      { seq: 1, shout: "got-this", guestId: alice.latest().you.guestId },
    ]);
  });
});
