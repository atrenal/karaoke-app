// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION, type Screen } from "@karaoke/shared";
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

async function join(screen: Screen, name?: string): Promise<Client> {
  const c = await h.client();
  await c.call("join", {
    contractVersion: CONTRACT_VERSION,
    roomCode: h.party.room.state.roomCode,
    screen,
    ...(name ? { name } : {}),
  });
  await c.waitFor(() => true);
  return c;
}

async function hostAdmin(): Promise<Client> {
  const admin = await join("admin");
  expect((await admin.call("set-pin", { pin: "1234" })).ok).toBe(true);
  await admin.waitFor(s => s.you.isHost);
  return admin;
}

const numbers = (c: Client) => c.latest().tvs.map(t => t.number);

describe("TV screens", () => {
  it("numbers TVs and shows hosts all of them, a TV itself, a phone none", async () => {
    const first = await join("tv");
    const second = await join("tv");
    const alice = await join("phone", "Alice");
    const admin = await hostAdmin();

    const all = (await admin.waitFor(s => s.tvs.length === 2)).tvs;
    expect(all.map(t => [t.number, t.role, t.you])).toEqual([
      [1, "main", false],
      [2, "mirror", false],
    ]);
    expect(first.latest().tvs).toEqual([{ ...all[0], you: true }]);
    expect(
      (await second.waitFor(s => s.tvs.length === 1)).tvs[0]
    ).toMatchObject({ number: 2, you: true });
    expect(alice.latest().tvs).toEqual([]);
  });

  it("reuses the lowest free number after a TV leaves", async () => {
    const first = await join("tv");
    await join("tv");
    const admin = await hostAdmin();
    first.socket.disconnect();
    await admin.waitFor(s => s.tvs.length === 1);
    expect(numbers(admin)).toEqual([2]);
    const third = await join("tv");
    const [self] = third.latest().tvs;
    expect(self.number).toBe(1);
    await admin.waitFor(s => s.tvs.some(t => t.id === self.id));
    expect(numbers(admin)).toEqual([1, 2]);
  });

  it("lets a host on /admin make a mirror main; the old main mirrors", async () => {
    const main = await join("tv");
    const mirror = await join("tv");
    const admin = await hostAdmin();
    const target = admin.latest().tvs.find(t => t.number === 2)!;

    expect(
      await admin.call("tv-claim", { actionId: actionId(), tvId: target.id })
    ).toEqual({ ok: true, data: null });
    await mirror.waitFor(s => s.you.tvRole === "main");
    await main.waitFor(s => s.you.tvRole === "mirror");
    const roles = (await admin.waitFor(s => s.tvs[1]?.role === "main")).tvs;
    expect(roles.map(t => t.role)).toEqual(["mirror", "main"]);
  });

  it("lets the host pick a mirror during the main TV's grace", async () => {
    const main = await join("tv");
    const mirror = await join("tv");
    const admin = await hostAdmin();
    main.socket.disconnect();
    await admin.waitFor(s => s.tvs.length === 1 && s.tvs[0].role === "mirror");
    const [left] = admin.latest().tvs;
    await admin.call("tv-claim", { actionId: actionId(), tvId: left.id });
    await mirror.waitFor(s => s.you.tvRole === "main");
    const picked = h.party.room.tv.main;
    // The grace timer was cleared: running it out changes nothing.
    h.clock.advance(60_000);
    expect(h.party.room.tv.main).toBe(picked);
  });

  it("moves playback reports to the new main TV mid-song", async () => {
    const main = await join("tv");
    const mirror = await join("tv");
    const admin = await hostAdmin();
    const alice = await join("phone", "Alice");
    await alice.call("add-song", { actionId: actionId(), trackId: SHORT.id });
    h.clock.advance(15_000);
    const { phase, currentItemId: queueItemId } = h.party.room.state.phase;
    expect(phase).toBe("song");
    const target = admin.latest().tvs.find(t => t.number === 2)!;
    await admin.call("tv-claim", { actionId: actionId(), tvId: target.id });
    await main.waitFor(s => s.you.tvRole === "mirror");

    const progress = { kind: "progress", queueItemId, positionSec: 1 };
    expect(await main.call("playback-report", progress)).toMatchObject({
      code: "NOT_MAIN_TV",
    });
    expect(await mirror.call("playback-report", progress)).toEqual({
      ok: true,
      data: null,
    });
    expect(h.party.room.state.phase).toMatchObject({
      phase: "song",
      currentItemId: queueItemId,
    });
  });

  it("refuses an unknown TV, and a TV named by a guest", async () => {
    await join("tv");
    const admin = await hostAdmin();
    expect(
      await admin.call("tv-claim", {
        actionId: actionId(),
        tvId: "tv_gone00000",
      })
    ).toMatchObject({ ok: false, code: "TV_NOT_FOUND" });
    const alice = await join("phone", "Bob");
    const [tv] = admin.latest().tvs;
    expect(
      await alice.call("tv-claim", { actionId: actionId(), tvId: tv.id })
    ).toMatchObject({ code: "NOT_HOST" });
  });
});
