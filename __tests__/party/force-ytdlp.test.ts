// @vitest-environment node
// Force yt-dlp ("yt-dlp first"): every YouTube song is fetched from its bumper on,
// and YouTube's embedded player is the backup.
import { describe, expect, it, vi } from "vitest";
import { RoomSnapshotSchema } from "@karaoke/shared";
import type { VideoFetcher } from "../../packages/server/src/media/video-cache.ts";
import {
  clearVideoCache,
  setForceYtdlp,
  setVideoFallback,
} from "../../packages/server/src/room/fallback.ts";
import {
  hostSkip,
  playback,
  playbackReport,
} from "../../packages/server/src/room/playback.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import { buildSnapshot } from "../../packages/server/src/room/snapshot.ts";
import { makeRoom, guest, LONG, VIDEO_YT } from "./helpers.ts";

const ID = "dQw4w9WgXcQ";

/** A fake yt-dlp whose cancel rejects the download in progress, like the real one. */
function fakeVideos(
  result: Promise<string>
): VideoFetcher & { cleared: number; cancelled: number } {
  let reject: (error: Error) => void = () => {};
  return {
    available: true,
    bytes: 0,
    cleared: 0,
    cancelled: 0,
    fetch: vi.fn(() =>
      Promise.race([result, new Promise<string>((_, r) => (reject = r))])
    ),
    path: () => null,
    cancel() {
      this.cancelled += 1;
      reject(new Error("Download cancelled"));
    },
    clear() {
      this.cleared += 1;
      this.cancel();
    },
  };
}

const viewer = {
  guestId: null,
  screen: "tv" as const,
  isHost: false,
  clientId: "tv",
};

const settle = () => new Promise(r => setTimeout(r, 0));

/** Force on, a YouTube song queued: it's in its bumper. */
function inBumper(videos: VideoFetcher) {
  const ctx = makeRoom();
  (ctx.room.deps as { videos?: VideoFetcher }).videos = videos;
  setForceYtdlp(ctx.room, true);
  addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
  return ctx;
}

function forced(videos: VideoFetcher) {
  const ctx = inBumper(videos);
  ctx.clock.advance(15_000);
  return ctx;
}

const refuse = (room: ReturnType<typeof makeRoom>["room"], message = "no") =>
  playbackReport(room, {
    kind: "error",
    queueItemId: room.state.phase.currentItemId!,
    message,
  });

describe("force yt-dlp", () => {
  it("fetches every YouTube song as it starts, without a refusal", async () => {
    const videos = fakeVideos(Promise.resolve(`${ID}.mp4`));
    const { room, db } = forced(videos);
    expect(room.state.phase.phase).toBe("song");
    expect(videos.fetch).toHaveBeenCalledWith(VIDEO_YT.sourceId, {
      keep: [VIDEO_YT.sourceId],
    });
    expect(room.state.download?.status).toBe("fetching");
    expect(room.state.phase.clock?.rate).toBe(0);
    await settle();
    expect(room.state.download?.status).toBe("ready");
    expect(room.state.phase.clock?.rate).toBe(1);
    const snap = RoomSnapshotSchema.parse(
      buildSnapshot(room, viewer, 1, false)
    );
    expect(snap.rules.forceYtdlp).toBe("on");
    expect(snap.rules.videoFallback).toBe("off");
    // Stored: a restart keeps it.
    expect(
      db.prepare("SELECT value FROM meta WHERE key = 'force_ytdlp'").get()
    ).toEqual({ value: "true" });
  });

  it("leaves songs from other sources alone", () => {
    const videos = fakeVideos(new Promise(() => {}));
    const ctx = makeRoom();
    (ctx.room.deps as { videos?: VideoFetcher }).videos = videos;
    setForceYtdlp(ctx.room, true);
    addSong(ctx.room, guest(ctx.room, "Alice"), LONG.id);
    ctx.clock.advance(15_000);
    expect(ctx.room.state.phase.phase).toBe("song");
    expect(videos.fetch).not.toHaveBeenCalled();
    expect(ctx.room.state.download).toBeNull();
  });

  it("cancels the download when switched off, unless the fallback is on", () => {
    const videos = fakeVideos(new Promise(() => {}));
    const { room } = forced(videos);
    setVideoFallback(room, true);
    setForceYtdlp(room, false);
    expect(videos.cancelled).toBe(0);
    setVideoFallback(room, false);
    expect(videos.cancelled).toBe(1);
  });

  it("is unavailable without yt-dlp, and the embed plays as before", () => {
    const ctx = makeRoom();
    setForceYtdlp(ctx.room, true);
    addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
    ctx.clock.advance(15_000);
    expect(ctx.room.state.download).toBeNull();
    expect(
      RoomSnapshotSchema.parse(buildSnapshot(ctx.room, viewer, 1, false)).rules
        .forceYtdlp
    ).toBe("unavailable");
  });

  it("starts the download in the bumper, so a quick one is ready by the song", async () => {
    const videos = fakeVideos(Promise.resolve(`${ID}.mp4`));
    const ctx = makeRoom();
    (ctx.room.deps as { videos?: VideoFetcher }).videos = videos;
    setForceYtdlp(ctx.room, true);
    addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
    expect(ctx.room.state.phase.phase).toBe("bumper");
    expect(videos.fetch).toHaveBeenCalledTimes(1);
    await settle();
    expect(ctx.room.state.download?.status).toBe("ready");
    ctx.clock.advance(15_000);
    expect(ctx.room.state.phase.phase).toBe("song");
    expect(ctx.room.state.phase.clock?.rate).toBe(1);
    expect(videos.fetch).toHaveBeenCalledTimes(1);
  });

  it("plays the song embedded when yt-dlp can't fetch it, and fails only if that fails too", async () => {
    const { room } = forced(fakeVideos(Promise.reject(new Error("nope"))));
    await settle();
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.download).toBeNull();
    expect(room.state.phase.clock).toMatchObject({
      anchorPositionSec: 0,
      rate: 1,
    });
    refuse(room);
    expect(room.state.phase.phase).toBe("lobby");
  });

  it("plays the song embedded when the TV can't play the copy", async () => {
    const { room } = forced(fakeVideos(Promise.resolve(`${ID}.mp4`)));
    await settle();
    expect(room.state.download?.status).toBe("ready");
    refuse(room, "Can't decode");
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.download).toBeNull();
  });

  it("ignores a TV error while the copy is still downloading", async () => {
    let finish: (file: string) => void = () => {};
    const videos = fakeVideos(new Promise(r => (finish = r)));
    const { room } = forced(videos);
    expect(refuse(room)).toMatchObject({ ok: true });
    expect(room.state.download?.status).toBe("fetching");
    expect(videos.cancelled).toBe(0);
    finish(`${ID}.mp4`);
    await settle();
    expect(room.state.download?.status).toBe("ready");
    expect(room.state.phase.clock?.rate).toBe(1);
  });

  it("holds the host's play while the copy downloads", () => {
    const { room } = forced(fakeVideos(new Promise(() => {})));
    expect(playback(room, { actionId: "a1", action: "play" })).toMatchObject({
      ok: false,
    });
  });

  it("cancels a bumper download on skip, stop and end of party", async () => {
    for (const leave of [
      (room: ReturnType<typeof makeRoom>["room"]) => hostSkip(room),
      (room: ReturnType<typeof makeRoom>["room"]) =>
        playback(room, { actionId: "s1", action: "stop" }),
      (room: ReturnType<typeof makeRoom>["room"]) => endParty(room, false),
    ]) {
      const videos = fakeVideos(new Promise(() => {}));
      const { room } = inBumper(videos);
      expect(room.state.download?.status).toBe("fetching");
      leave(room);
      await settle();
      expect(videos.cancelled).toBeGreaterThan(0);
      expect(room.state.phase.phase).not.toBe("song");
      expect(room.state.phase.phase).not.toBe("bumper");
    }
  });

  it("plays the song embedded when the host clears the copies mid-download", async () => {
    const videos = fakeVideos(new Promise(() => {}));
    const { room } = forced(videos);
    clearVideoCache(room);
    await settle();
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.download).toBeNull();
    expect(room.state.phase.clock?.rate).toBe(1);
  });

  it("fetches the song in its bumper when switched on then", () => {
    const videos = fakeVideos(new Promise(() => {}));
    const ctx = makeRoom();
    (ctx.room.deps as { videos?: VideoFetcher }).videos = videos;
    addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
    expect(ctx.room.state.phase.phase).toBe("bumper");
    expect(videos.fetch).not.toHaveBeenCalled();
    setForceYtdlp(ctx.room, true);
    expect(videos.fetch).toHaveBeenCalledTimes(1);
    expect(ctx.room.state.download?.status).toBe("fetching");
    // Switching it again doesn't start a second download.
    setForceYtdlp(ctx.room, true);
    expect(videos.fetch).toHaveBeenCalledTimes(1);
  });

  it("survives a server restart", () => {
    const { db } = forced(fakeVideos(new Promise(() => {})));
    expect(makeRoom({ db }).room.state.forceYtdlp).toBe(true);
  });
});
