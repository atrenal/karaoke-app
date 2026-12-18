// @vitest-environment node
// The host's switch for music between songs (#112): on by default, stored, host only.
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { setGapMusic } from "../../packages/server/src/room/gap-music.ts";
import { loadRoom } from "../../packages/server/src/store/repo.ts";
import { makeRoom } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

describe("set-gap-music", () => {
  it("is on by default and the switch is stored", () => {
    const { room, db } = makeRoom();
    expect(room.state.gapMusic).toBe(true);
    expect(loadRoom(db).meta.gapMusic).toBe(true);
    setGapMusic(room, false);
    expect(room.state.gapMusic).toBe(false);
    expect(loadRoom(db).meta.gapMusic).toBe(false);
    expect(makeRoom({ db }).room.state.gapMusic).toBe(false);
  });

  let h: Harness | null = null;
  afterEach(async () => {
    await h?.close();
    h = null;
  });

  it("only the host can turn it off, and everyone sees it", async () => {
    h = await startHarness();
    const roomCode = h.party.room.state.roomCode;
    const join = (screen: "phone" | "admin", name?: string) =>
      h!.client().then(async c => {
        await c.call("join", {
          contractVersion: CONTRACT_VERSION,
          roomCode,
          screen,
          name,
        });
        return c;
      });
    const alice = await join("phone", "Alice");
    const admin = await join("admin");
    await admin.call("set-pin", { pin: "1234" });
    expect(alice.latest().rules.gapMusic).toBe(true);
    expect(
      await alice.call("set-gap-music", { actionId: actionId(), on: false })
    ).toMatchObject({ code: "NOT_HOST" });
    expect(
      await admin.call("set-gap-music", { actionId: actionId(), on: false })
    ).toEqual({ ok: true, data: null });
    await alice.waitFor(s => !s.rules.gapMusic);
  });
});
