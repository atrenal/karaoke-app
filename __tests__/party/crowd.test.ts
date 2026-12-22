// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import {
  CHEER_RULES,
  CONTRACT_VERSION,
  CROWD_BASELINE_START,
  CROWD_SCORE,
  crowdBaselineStep,
  crowdReaction,
  PARTY_RULES,
  type CheerTick,
} from "@karaoke/shared";
import { TICK_MS } from "../../packages/server/src/room/cheering.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import { playback } from "../../packages/server/src/room/playback.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import { rateSong } from "../../packages/server/src/room/scoring.ts";
import {
  VOTE_CHECK_MS,
  skipVoteView,
  voteSkip,
} from "../../packages/server/src/room/vote-skip.ts";
import { guest, LONG, makeRoom } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

function singing(names = ["Bob", "Cara"]) {
  const ctx = makeRoom();
  const alice = guest(ctx.room, "Alice");
  const others = names.map(n => guest(ctx.room, n));
  addSong(ctx.room, alice, LONG.id);
  ctx.clock.advance(15_000);
  const ticks: CheerTick[] = [];
  ctx.room.onCheerTick(t => ticks.push(t));
  const itemId = ctx.room.current()!.id;
  return { ...ctx, alice, others, ticks, itemId };
}

const pause = (room: ReturnType<typeof makeRoom>["room"]) =>
  playback(room, { actionId: "act_00000001", action: "pause" });

describe("cheering", () => {
  it("fills the meter, sends bursts in ticks and decays", () => {
    const { room, clock, others, ticks, itemId } = singing();
    expect(room.cheering.receive(others[0], { counts: { "🔥": 5 } })).toBe(
      true
    );
    room.cheering.receive(others[1], { counts: { "👏": 2, "❤️": 1 } });
    clock.advance(TICK_MS);
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toMatchObject({ seq: 1, queueItemId: itemId });
    expect(ticks[0].bursts).toHaveLength(3);
    expect(ticks[0].meter).toBeGreaterThan(0.5);
    expect(ticks[0].meter).toBeLessThanOrEqual(1);
    clock.advance(20_000);
    const last = ticks[ticks.length - 1];
    expect(last.meter).toBe(0);
    expect(last.bursts).toEqual([]);
    const count = ticks.length;
    clock.advance(10_000);
    expect(ticks).toHaveLength(count);
  });

  it("rate-limits batches per guest", () => {
    const { room, clock, others } = singing();
    const sent = Array.from({ length: 5 }, () =>
      room.cheering.receive(others[0], { counts: { "🔥": 1 } })
    );
    expect(sent).toEqual([true, true, true, false, false]);
    expect(room.cheering.receive(others[1], { counts: { "🔥": 1 } })).toBe(
      true
    );
    clock.advance(CHEER_RULES.batchRefillMs);
    expect(room.cheering.receive(others[0], { counts: { "🔥": 1 } })).toBe(
      true
    );
  });

  it("starts applause when the meter is held high", () => {
    const { room, clock, others, ticks } = singing();
    for (let i = 0; i < 12; i++) {
      for (const g of others)
        room.cheering.receive(g, { counts: { "🔥": 20 } });
      clock.advance(250);
    }
    expect(ticks.some(t => t.applause)).toBe(true);
    clock.advance(20_000);
    expect(ticks[ticks.length - 1].applause).toBe(false);
  });

  it("lets the singer's own taps fill the hype meter but not the score", () => {
    const { room, clock, alice, ticks, itemId } = singing();
    room.cheering.receive(alice, { counts: { "🎤": 5 } });
    clock.advance(TICK_MS);
    expect(ticks[0].bursts).toHaveLength(1);
    expect(ticks[0].meter).toBeGreaterThan(0.4);
    expect(room.cheering.result(itemId, 60_000)).toEqual({
      reaction: 0,
      taps: 0,
    });
  });

  it("fills the hype meter but not the score while paused", () => {
    const { room, clock, others, ticks, itemId } = singing();
    pause(room);
    room.cheering.receive(others[0], { counts: { "🔥": 5 } });
    clock.advance(TICK_MS);
    expect(ticks[0].meter).toBeGreaterThan(0.4);
    expect(ticks[0].bursts).toHaveLength(1);
    expect(room.cheering.result(itemId, 60_000).taps).toBe(0);
  });

  it("blasts when the hype meter fills, then empties for the next one", () => {
    const { room, clock, others, ticks } = singing();
    room.cheering.receive(others[0], { counts: { "🔥": 9 } });
    clock.advance(TICK_MS);
    expect(ticks[0]).toMatchObject({ blasts: 0 });
    room.cheering.receive(others[1], { counts: { "👏": 2 } });
    clock.advance(TICK_MS);
    expect(ticks[1].blasts).toBe(1);
    expect(ticks[1].meter).toBeLessThan(0.1);
    room.cheering.receive(others[0], { counts: { "🔥": 10 } });
    clock.advance(TICK_MS);
    expect(ticks[2].blasts).toBe(2);
  });

  it("carries taps past a full meter over to the next blast", () => {
    const { room, clock, others, ticks } = singing();
    room.cheering.receive(others[0], { counts: { "🔥": 13 } });
    clock.advance(TICK_MS);
    expect(ticks[0].blasts).toBe(1);
    expect(ticks[0].meter).toBeGreaterThan(0.2);
    expect(ticks[0].meter).toBeLessThan(0.3);
    room.cheering.receive(others[1], { counts: { "🔥": 50 } });
    clock.advance(TICK_MS);
    expect(ticks[1].blasts).toBe(2);
    expect(ticks[1].meter).toBeLessThanOrEqual(CHEER_RULES.hypeBlastLevel / 2);
  });

  it("fills the hype meter with soundboard sounds during the song", () => {
    const { room, clock, others, ticks } = singing();
    room.state.soundboard = true;
    expect(room.soundboard.play(others[0], "airhorn")).toBe(true);
    clock.advance(TICK_MS);
    expect(ticks[0].meter).toBeCloseTo(
      CHEER_RULES.hypeTapsPerSound * CHEER_RULES.hypeFillPerTap,
      1
    );
    expect(ticks[0].bursts).toEqual([]);
  });

  it("counts a guest's soundboard sound toward the score, but not the singer's", () => {
    const { room, alice, others, itemId } = singing();
    room.state.soundboard = true;
    expect(room.soundboard.play(alice, "airhorn")).toBe(true);
    expect(room.cheering.result(itemId, 60_000).reaction).toBe(0);
    room.cheering.receive(others[0], { counts: { "🔥": 5 } });
    room.cheering.soundPlayed(others[0]);
    expect(room.cheering.result(itemId, 60_000)).toEqual({
      reaction: Math.sqrt(5 + CROWD_SCORE.tapsPerSound),
      taps: 5,
    });
  });

  it("starts each song's hype and blasts from zero, and ignores taps between songs", () => {
    const { room, clock, others, ticks, itemId } = singing();
    room.cheering.receive(others[0], { counts: { "🔥": 10 } });
    clock.advance(TICK_MS);
    expect(ticks[0].blasts).toBe(1);
    room.cheering.startSong("q_other00001");
    room.cheering.receive(others[1], { counts: { "🔥": 5 } });
    clock.advance(20_000);
    expect(ticks.slice(1).every(t => t.blasts === 0 && t.meter === 0)).toBe(
      true
    );
    expect(ticks[ticks.length - 1].queueItemId).toBe(itemId);
  });

  it("feeds the crowd's reaction and the cheer count into the score and history", () => {
    const { room, clock, others, db, itemId } = singing();
    for (let i = 0; i < 20; i++) {
      for (const g of others)
        room.cheering.receive(g, { counts: { "🔥": 10 } });
      clock.advance(300);
    }
    clock.advance(LONG.durationSec * 1000);
    const row = db
      .prepare("SELECT cheers, rating FROM history WHERE queue_item_id = ?")
      .get(itemId) as { cheers: number; rating: string };
    expect(row.cheers).toBe(400);
    // Two guests with 200 taps each over the whole song, against a fresh party.
    const reaction = crowdReaction([200, 200], LONG.durationSec * 1000);
    expect(JSON.parse(row.rating)).toEqual(
      rateSong(itemId, reaction, CROWD_BASELINE_START, false)
    );
    expect(room.state.crowd).toEqual(
      crowdBaselineStep(CROWD_BASELINE_START, reaction)
    );
    expect(
      JSON.parse(
        (
          db
            .prepare("SELECT value FROM meta WHERE key = 'crowd_baseline'")
            .get() as { value: string }
        ).value
      )
    ).toEqual(room.state.crowd);
  });

  it("keeps the party's baseline over a restart, and end-party resets it", () => {
    const { room, clock, others, db } = singing();
    room.cheering.receive(others[0], { counts: { "🔥": 50 } });
    clock.advance(LONG.durationSec * 1000);
    const learned = room.state.crowd;
    expect(learned.songs).toBe(1);
    room.dispose();
    const second = makeRoom({ db });
    expect(second.room.state.crowd).toEqual(learned);
    endParty(second.room, false);
    expect(second.room.state.crowd).toEqual(CROWD_BASELINE_START);
    second.room.dispose();
    expect(makeRoom({ db }).room.state.crowd).toEqual(CROWD_BASELINE_START);
  });

  it("starts each song from zero", () => {
    const { room, others, itemId } = singing();
    room.cheering.receive(others[0], { counts: { "🔥": 10 } });
    expect(room.cheering.result(itemId, 60_000).taps).toBe(10);
    room.cheering.startSong("q_otheritem1");
    expect(room.cheering.result(itemId, 60_000)).toEqual({
      reaction: 0,
      taps: 0,
    });
  });
});

describe("vote skip", () => {
  it("skips once half the eligible guests vote, with the penalty", () => {
    const { room, others, itemId, db } = singing(["Bob", "Cara", "Dan", "Eve"]);
    room.cheering.receive(others[2], { counts: { "🔥": 40 } });
    expect(skipVoteView(room, others[0])).toEqual({
      queueItemId: itemId,
      votes: 0,
      needed: 2,
      youVoted: false,
    });
    expect(voteSkip(room, others[0], itemId).ok).toBe(true);
    expect(skipVoteView(room, others[0])).toMatchObject({
      votes: 1,
      youVoted: true,
    });
    expect(voteSkip(room, others[0], itemId)).toMatchObject({
      code: "ALREADY_VOTED",
    });
    expect(voteSkip(room, others[1], itemId).ok).toBe(true);
    expect(room.state.phase.phase).toBe("score");
    const row = db
      .prepare("SELECT status FROM history WHERE queue_item_id = ?")
      .get(itemId) as { status: string };
    expect(row.status).toBe("vote-skipped");
    const reaction = crowdReaction([40], 0);
    expect(room.state.lastScore?.rating.score).toBe(
      rateSong(itemId, reaction, CROWD_BASELINE_START, false).score - 15
    );
  });

  it("refuses the singer, closed songs and other phases", () => {
    const { room, alice, others, itemId } = singing();
    expect(voteSkip(room, alice, itemId)).toMatchObject({
      code: "CANNOT_VOTE_OWN_SONG",
    });
    expect(voteSkip(room, others[0], "q_otheritem1")).toMatchObject({
      code: "VOTING_CLOSED",
    });
    pause(room);
    expect(skipVoteView(room, null)).not.toBeNull();
    const fresh = makeRoom();
    const a = guest(fresh.room, "A");
    const b = guest(fresh.room, "B");
    addSong(fresh.room, a, LONG.id);
    const bumperItem = fresh.room.current()!.id;
    expect(voteSkip(fresh.room, b, bumperItem)).toMatchObject({
      code: "VOTING_CLOSED",
    });
    expect(skipVoteView(fresh.room, b)).toBeNull();
  });

  it("skips when the eligible set shrinks under the votes already cast", () => {
    const { room, clock, others, itemId, db } = singing(["Bob", "Cara", "Dan"]);
    voteSkip(room, others[0], itemId);
    expect(room.state.phase.phase).toBe("song");
    expect(skipVoteView(room, null)).toMatchObject({ votes: 1, needed: 2 });
    // Cara and Dan's phones went quiet over five minutes ago.
    const stale = clock.now() - PARTY_RULES.voterActiveWindowMs - 1;
    for (const id of others.slice(1))
      room.state.guests.get(id)!.lastSeenAt = stale;
    clock.advance(VOTE_CHECK_MS);
    const row = db
      .prepare("SELECT status FROM history WHERE queue_item_id = ?")
      .get(itemId) as { status: string } | undefined;
    expect(row?.status).toBe("vote-skipped");
  });

  it("resets the votes for the next song", () => {
    const { room, clock, alice, others, itemId } = singing([
      "Bob",
      "Cara",
      "Dan",
    ]);
    addSong(room, others[1], LONG.id);
    voteSkip(room, others[0], itemId);
    voteSkip(room, others[2], itemId);
    expect(room.state.phase.phase).toBe("score");
    clock.advance(30_000);
    const next = room.current()!;
    expect(next.guestId).toBe(others[1]);
    expect(skipVoteView(room, alice)).toMatchObject({ votes: 0 });
  });
});

describe("over the wire", () => {
  let h: Harness;
  afterEach(async () => {
    await h.close();
  });

  it("streams cheer ticks to every screen and skips by vote", async () => {
    h = await startHarness();
    const code = h.party.room.state.roomCode;
    const join = async (name: string) => {
      const c = await h.client();
      await c.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode: code,
        screen: "phone",
        name,
      });
      return c;
    };
    const tv = await h.client();
    await tv.call("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: code,
      screen: "tv",
    });
    const ticks: CheerTick[] = [];
    tv.socket.on("cheer-tick", t => ticks.push(t));
    const alice = await join("Alice");
    const bob = await join("Bob");
    await alice.call("add-song", { actionId: actionId(), trackId: LONG.id });
    h.clock.advance(15_000);
    const song = await bob.waitFor(s => s.skipVote !== null);
    expect(song.skipVote).toMatchObject({ votes: 0, needed: 1 });

    bob.socket.emit("cheer", { counts: { "🔥": 3 } });
    tv.socket.emit("cheer", { counts: { "🔥": 3 } });
    await new Promise(r => setTimeout(r, 30));
    h.clock.advance(TICK_MS);
    await new Promise(r => setTimeout(r, 30));
    expect(ticks[0]?.bursts).toEqual([
      { emoji: "🔥", count: 3, guestId: song.guests[1].id },
    ]);

    expect(
      await alice.call("vote-skip", {
        actionId: actionId(),
        queueItemId: song.currentItem!.id,
      })
    ).toMatchObject({ code: "CANNOT_VOTE_OWN_SONG" });
    expect(
      await tv.call("vote-skip", {
        actionId: actionId(),
        queueItemId: song.currentItem!.id,
      })
    ).toMatchObject({ code: "NOT_JOINED" });
    expect(
      await bob.call("vote-skip", {
        actionId: actionId(),
        queueItemId: song.currentItem!.id,
      })
    ).toMatchObject({ ok: true });
    await tv.waitFor(s => s.phase.phase === "score");
  });
});
