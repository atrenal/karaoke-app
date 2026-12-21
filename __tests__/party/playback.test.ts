// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CROWD_BASELINE_START,
  crowdReaction,
  type Playback,
} from "@karaoke/shared";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import {
  hostSkip,
  playback,
  playbackReport,
} from "../../packages/server/src/room/playback.ts";
import { rateSong } from "../../packages/server/src/room/scoring.ts";
import { makeRoom, guest, SHORT, LONG, VIDEO_YT } from "./helpers.ts";

const actionId = "act_00000001";
type Cmd = Playback extends infer P
  ? P extends { actionId: string }
    ? Omit<P, "actionId">
    : never
  : never;
const send = (room: ReturnType<typeof makeRoom>["room"], cmd: Cmd) =>
  playback(room, { actionId, ...cmd } as Playback);

function singing(trackId = LONG.id) {
  const ctx = makeRoom();
  const alice = guest(ctx.room, "Alice");
  addSong(ctx.room, alice, trackId);
  ctx.clock.advance(15_000);
  return { ...ctx, alice };
}

describe("host playback controls", () => {
  it("pauses and resumes on the server clock", () => {
    const { room, clock } = singing();
    clock.advance(20_000);
    expect(send(room, { action: "pause" }).ok).toBe(true);
    expect(room.state.phase.clock).toMatchObject({
      anchorPositionSec: 20,
      rate: 0,
    });
    expect(room.state.phase.endsAt).toBeNull();
    clock.advance(60_000);
    expect(room.state.phase.phase).toBe("song");
    expect(send(room, { action: "pause" })).toMatchObject({
      code: "INVALID_PHASE",
    });
    expect(send(room, { action: "play" }).ok).toBe(true);
    expect(room.state.phase.endsAt).toBe(
      clock.t + (LONG.durationSec - 20) * 1000
    );
    expect(send(room, { action: "play" }).ok).toBe(true);
  });

  it("seeks within the song, keeping play or pause", () => {
    const { room, clock } = singing();
    send(room, { action: "seek", positionSec: 100 });
    expect(room.state.phase.clock).toMatchObject({
      anchorPositionSec: 100,
      rate: 1,
    });
    send(room, { action: "pause" });
    send(room, { action: "seek", positionSec: 9999 });
    expect(room.state.phase.clock).toMatchObject({
      anchorPositionSec: LONG.durationSec - 1,
      rate: 0,
    });
    void clock;
  });

  it("restarts from zero and starts the song early from the bumper", () => {
    const ctx = makeRoom();
    const alice = guest(ctx.room, "Alice");
    addSong(ctx.room, alice, LONG.id);
    expect(send(ctx.room, { action: "restart" }).ok).toBe(true);
    expect(ctx.room.state.phase.phase).toBe("song");
    ctx.clock.advance(5_000);
    send(ctx.room, { action: "restart" });
    expect(ctx.room.state.phase.clock).toMatchObject({
      anchorServerMs: ctx.clock.t,
      anchorPositionSec: 0,
    });
    hostSkip(ctx.room);
    expect(send(ctx.room, { action: "restart" })).toMatchObject({
      code: "INVALID_PHASE",
    });
  });

  it("plays from the bumper straight into the song", () => {
    const ctx = makeRoom();
    addSong(ctx.room, guest(ctx.room, "A"), SHORT.id);
    send(ctx.room, { action: "play" });
    expect(ctx.room.state.phase.phase).toBe("song");
  });

  it("stops back to the front of the queue and plays again from the bumper", () => {
    const { room, clock } = singing();
    clock.advance(10_000);
    expect(send(room, { action: "stop" }).ok).toBe(true);
    expect(room.state.phase.phase).toBe("stopped");
    expect(room.state.queue[0].status).toBe("pending");
    expect(send(room, { action: "stop" }).ok).toBe(true);
    expect(send(room, { action: "seek", positionSec: 3 })).toMatchObject({
      code: "INVALID_PHASE",
    });
    expect(send(room, { action: "play" }).ok).toBe(true);
    expect(room.state.phase.phase).toBe("bumper");
  });

  it("refuses play with an empty queue or during scores", () => {
    const ctx = makeRoom();
    expect(send(ctx.room, { action: "play" })).toMatchObject({
      code: "INVALID_PHASE",
    });
    addSong(ctx.room, guest(ctx.room, "A"), SHORT.id);
    ctx.clock.advance(45_000);
    expect(ctx.room.state.phase.phase).toBe("score");
    expect(send(ctx.room, { action: "play" })).toMatchObject({
      code: "INVALID_PHASE",
    });
  });

  it("sets volume and mute in any phase and persists them", () => {
    const { room, db } = singing();
    send(room, { action: "volume", volume: 0.4 });
    send(room, { action: "mute", muted: true });
    expect(room.state.phase).toMatchObject({ volume: 0.4, muted: true });
    const reloaded = makeRoom({ db }).room;
    expect(reloaded.state.phase).toMatchObject({ volume: 0.4, muted: true });
  });
});

describe("host skip", () => {
  it("skips the song unscored and moves on", () => {
    const { room, db } = singing();
    expect(hostSkip(room).ok).toBe(true);
    expect(room.state.phase.phase).toBe("lobby");
    expect(room.state.lastScore).toBeNull();
    const row = db.prepare("SELECT status, rating FROM history").get();
    expect(row).toEqual({ status: "host-skipped", rating: null });
  });

  it("cuts the score screen short", () => {
    const { room, clock } = singing(SHORT.id);
    clock.advance(30_000);
    expect(room.state.phase.phase).toBe("score");
    hostSkip(room);
    expect(room.state.phase.phase).toBe("lobby");
  });

  it("drops the waiting song while stopped and stays stopped", () => {
    const { room, alice } = singing();
    addSong(room, guest(room, "Bob"), SHORT.id);
    send(room, { action: "stop" });
    hostSkip(room);
    expect(room.state.phase.phase).toBe("stopped");
    expect(room.state.queue).toHaveLength(1);
    hostSkip(room);
    expect(room.state.phase.phase).toBe("lobby");
    expect(hostSkip(room)).toMatchObject({ code: "INVALID_PHASE" });
    void alice;
  });
});

describe("main TV playback reports", () => {
  const report = (room: ReturnType<typeof makeRoom>["room"], r: object) =>
    playbackReport(room, {
      queueItemId: room.state.phase.currentItemId!,
      ...r,
    } as never);

  it("re-anchors only past the drift threshold", () => {
    const { room, clock } = singing();
    clock.advance(20_000);
    const before = room.state.phase.clock;
    report(room, { kind: "progress", positionSec: 21 });
    expect(room.state.phase.clock).toBe(before);
    report(room, { kind: "progress", positionSec: 17 });
    expect(room.state.phase.clock).toMatchObject({
      anchorServerMs: clock.t,
      anchorPositionSec: 17,
    });
  });

  it("ignores progress while paused and reports for other items", () => {
    const { room } = singing();
    send(room, { action: "pause" });
    const before = room.state.phase.clock;
    report(room, { kind: "progress", positionSec: 50 });
    playbackReport(room, { kind: "ended", queueItemId: "q_other000" });
    expect(room.state.phase.clock).toBe(before);
  });

  it("scores an early 'ended' per minute of how far the server clock got", () => {
    const { room, clock } = singing();
    const bob = guest(room, "Bob");
    const id = room.state.phase.currentItemId!;
    room.cheering.receive(bob, { counts: { "🔥": 25 } });
    clock.advance(LONG.durationSec * 500);
    report(room, { kind: "ended" });
    expect(room.state.phase.phase).toBe("score");
    const reaction = crowdReaction([25], LONG.durationSec * 500);
    expect(room.state.lastScore?.rating).toEqual(
      rateSong(id, reaction, CROWD_BASELINE_START, false)
    );
  });

  it("gives a song nobody cheered no score", () => {
    const { room, clock } = singing();
    clock.advance((LONG.durationSec - 3) * 1000);
    report(room, { kind: "ended" });
    expect(room.state.lastScore?.rating).toMatchObject({
      score: 0,
      grade: "F",
    });
  });

  it("records an 'error' as failed and unscored, with no retry", () => {
    const { room, db } = singing();
    report(room, { kind: "error", message: "decode failed" });
    expect(room.state.phase.phase).toBe("lobby");
    expect(room.state.lastScore).toBeNull();
    // Every history row bumps scoresVersion, unscored ones included.
    expect(room.state.scoresVersion).toBe(1);
    const row = db.prepare("SELECT status, rating FROM history").get();
    expect(row).toEqual({ status: "failed", rating: null });
  });

  it("ends real media at duration + 5 s if the TV never reports", () => {
    const { room, clock } = singing(VIDEO_YT.id);
    clock.advance(VIDEO_YT.durationSec * 1000);
    expect(room.state.phase.phase).toBe("song");
    clock.advance(5_000);
    expect(room.state.phase.phase).toBe("score");
  });

  it("takes a YouTube video's real length from the TV", () => {
    const { room, clock } = singing(VIDEO_YT.id);
    clock.advance(10_000);
    report(room, { kind: "progress", positionSec: 9.5, durationSec: 250 });
    expect(room.current()?.track.durationSec).toBe(250);
    expect(room.state.phase.endsAt).toBe(clock.t + 240.5 * 1000);
    // Saved, so a restart keeps it; a near-identical length changes nothing.
    const before = room.state.phase.clock;
    report(room, { kind: "progress", positionSec: 9.5, durationSec: 250.4 });
    expect(room.state.phase.clock).toBe(before);
  });

  it("ends a video that outlasts its estimate, whatever the TV reports", () => {
    const { room, clock } = singing(VIDEO_YT.id);
    clock.advance(VIDEO_YT.durationSec * 1000);
    for (const at of [101, 103]) {
      report(room, { kind: "progress", positionSec: at });
      clock.advance(2_000);
    }
    report(room, { kind: "progress", positionSec: 105 });
    expect(room.state.phase.phase).toBe("song");
    clock.advance(1_000);
    expect(room.state.phase.phase).toBe("score");
  });

  it("keeps a real length when an ad before the video reports a shorter one", () => {
    const { room, clock } = singing(VIDEO_YT.id);
    clock.advance(3_000);
    report(room, { kind: "progress", positionSec: 3, durationSec: 15 });
    expect(room.current()?.track.durationSec).toBe(VIDEO_YT.durationSec);
  });

  it("doesn't end a YouTube song while the TV says its video is still playing", () => {
    const { room, clock } = singing(VIDEO_YT.id);
    clock.advance(104_000); // the fallback would end it at 105 s
    report(room, { kind: "progress", positionSec: 99.5 });
    clock.advance(9_000);
    expect(room.state.phase.phase).toBe("song");
    clock.advance(1_000);
    expect(room.state.phase.phase).toBe("score");
  });

  it("doesn't let a report sent before a host seek undo it", () => {
    const { room, clock } = singing();
    clock.advance(20_000);
    send(room, { action: "seek", positionSec: 120 });
    report(room, { kind: "progress", positionSec: 20 });
    expect(room.state.phase.clock).toMatchObject({ anchorPositionSec: 120 });
    clock.advance(3_000);
    report(room, { kind: "progress", positionSec: 20 });
    expect(room.state.phase.clock).toMatchObject({ anchorPositionSec: 20 });
  });

  it("ignores a reported length for local songs", () => {
    const { room } = singing();
    report(room, { kind: "progress", positionSec: 0, durationSec: 999 });
    expect(room.current()?.track.durationSec).toBe(LONG.durationSec);
  });
});

describe("TV roles", () => {
  it("makes the first TV main and later ones mirrors", () => {
    const { room } = makeRoom();
    expect(room.tv.joined("tv1")).toBe("main");
    expect(room.tv.joined("tv1")).toBe("main");
    expect(room.tv.joined("tv2")).toBe("mirror");
    room.tv.claim("tv2");
    expect(room.tv.main).toBe("tv2");
    room.tv.left("tv1");
    expect(room.tv.main).toBe("tv2");
  });

  it("pauses 30 s after the main TV drops, unless a TV takes over", () => {
    const { room, clock } = singing();
    room.tv.joined("tv1");
    room.tv.left("tv1");
    clock.advance(29_000);
    expect(room.state.phase.clock?.rate).toBe(1);
    clock.advance(1_000);
    expect(room.state.phase.clock?.rate).toBe(0);

    const other = singing();
    other.room.tv.joined("tv1");
    other.room.tv.left("tv1");
    other.room.tv.joined("tv3");
    other.clock.advance(60_000);
    expect(other.room.state.phase.clock?.rate).toBe(1);
  });

  it("hands over to the longest-connected mirror when the main TV doesn't come back", () => {
    const { room, clock } = singing();
    room.tv.joined("tv1");
    room.tv.joined("tv2");
    room.tv.joined("tv3");
    room.tv.left("tv2");
    expect(room.tv.main).toBe("tv1");
    room.tv.left("tv1");
    expect(room.tv.main).toBeNull();
    clock.advance(29_000);
    expect(room.tv.main).toBeNull();
    clock.advance(1_000);
    expect(room.tv.main).toBe("tv3");
    expect(room.state.phase.clock?.rate).toBe(1);
  });

  it("keeps a TV that rejoins during the grace as main, even on a new connection", () => {
    const { room, clock } = singing();
    room.tv.joined("tv1");
    room.tv.joined("tv2");
    room.tv.left("tv1");
    expect(room.tv.joined("tv1-again")).toBe("main");
    clock.advance(60_000);
    expect(room.tv.main).toBe("tv1-again");
  });

  it("pauses when the last mirror leaves during the grace", () => {
    const { room, clock } = singing();
    room.tv.joined("tv1");
    room.tv.joined("tv2");
    room.tv.left("tv1");
    room.tv.left("tv2");
    clock.advance(30_000);
    expect(room.tv.main).toBeNull();
    expect(room.state.phase.clock?.rate).toBe(0);
  });

  it("keeps a TV claimed during the grace", () => {
    const { room, clock } = singing();
    room.tv.joined("tv1");
    room.tv.joined("tv2");
    room.tv.joined("tv3");
    room.tv.left("tv1");
    room.tv.claim("tv3");
    clock.advance(60_000);
    expect(room.tv.main).toBe("tv3");
    expect(room.state.phase.clock?.rate).toBe(1);
  });

  it("starts a stopped party once a mirror is promoted", () => {
    const { room, clock } = singing();
    room.tv.joined("tv1");
    room.tv.joined("tv2");
    room.tv.left("tv1");
    room.stop();
    room.state.heldByHost = false; // stopped as after a restart, not by the host
    clock.advance(30_000);
    expect(room.tv.main).toBe("tv2");
    expect(room.state.phase.phase).toBe("bumper");
  });
});

describe("restart recovery", () => {
  it("comes back stopped with the interrupted song first and unplayed", () => {
    const { room, db, alice } = singing();
    addSong(room, guest(room, "Bob"), SHORT.id);
    const interrupted = room.current()!.id;
    room.dispose();
    const after = makeRoom({ db }).room;
    expect(after.state.phase.phase).toBe("stopped");
    expect(after.state.queue.map(i => [i.id, i.status])[0]).toEqual([
      interrupted,
      "pending",
    ]);
    expect(after.state.queue).toHaveLength(2);
    expect(after.state.roomCode).toBe(room.state.roomCode);
    expect(after.state.guests.get(alice)?.name).toBe("Alice");
  });

  it("comes back in the lobby when nothing was queued", () => {
    const { room, db } = makeRoom();
    room.dispose();
    expect(makeRoom({ db }).room.state.phase.phase).toBe("lobby");
  });
});
