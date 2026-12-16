// @vitest-environment node
// The yt-dlp fallback: opt-in, only for videos YouTube refuses to play embedded.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CONTRACT_VERSION, RoomSnapshotSchema } from "@karaoke/shared";
import type { VideoFetcher } from "../../packages/server/src/media/video-cache.ts";
import { parseRange } from "../../packages/server/src/http/media.ts";
import { createHttpServer } from "../../packages/server/src/http/server.ts";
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

describe("byte ranges", () => {
  it("reads the ranges a video element asks for", () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=200-", 100)).toBe("bad");
    expect(parseRange("bytes=-", 100)).toBe("bad");
    expect(parseRange("items=1-2", 100)).toBe("bad");
  });
});

function fakeVideos(
  result: Promise<string>
): VideoFetcher & { cleared: number; cancelled: number } {
  return {
    available: true,
    bytes: 0,
    cleared: 0,
    cancelled: 0,
    fetch: vi.fn(() => result),
    path: () => null,
    cancel() {
      this.cancelled += 1;
    },
    clear() {
      this.cleared += 1;
    },
  };
}

function singingYouTube(videos: VideoFetcher) {
  const ctx = makeRoom();
  (ctx.room.deps as { videos?: VideoFetcher }).videos = videos;
  addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
  ctx.clock.advance(15_000);
  const itemId = ctx.room.state.phase.currentItemId!;
  const refuse = () =>
    playbackReport(ctx.room, {
      kind: "error",
      queueItemId: itemId,
      message: "The video's owner blocks playing it here",
    });
  return { ...ctx, itemId, refuse };
}

const viewer = {
  guestId: null,
  screen: "tv" as const,
  isHost: false,
  clientId: "tv",
};

describe("the fallback in the room", () => {
  it("is off by default: a refused video fails as before", () => {
    const { room, refuse } = singingYouTube(fakeVideos(new Promise(() => {})));
    refuse();
    expect(room.state.phase.phase).toBe("lobby");
  });

  it("fetches a refused video, waits at 0, then plays the copy", async () => {
    const videos = fakeVideos(Promise.resolve(`${ID}.mp4`));
    const { room, itemId, refuse } = singingYouTube(videos);
    setVideoFallback(room, true);
    refuse();
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.phase.clock).toMatchObject({
      anchorPositionSec: 0,
      rate: 0,
    });
    expect(room.state.download).toEqual({
      queueItemId: itemId,
      status: "fetching",
      url: null,
    });
    await Promise.resolve();
    expect(room.state.download).toMatchObject({
      status: "ready",
      url: `/media/video/${ID}.mp4`,
    });
    expect(room.state.phase.clock?.rate).toBe(1);
    const snap = RoomSnapshotSchema.parse(
      buildSnapshot(room, viewer, 1, false)
    );
    expect(snap.download?.status).toBe("ready");
    expect(snap.rules.videoFallback).toBe("on");
    expect(snap.contractVersion).toBe(CONTRACT_VERSION);
    // The copy failing too fails the song.
    refuse();
    expect(room.state.phase.phase).toBe("lobby");
    expect(
      RoomSnapshotSchema.parse(buildSnapshot(room, viewer, 1, false)).download
    ).toBeNull();
  });

  it("fails the song when yt-dlp can't fetch it", async () => {
    const { room, refuse } = singingYouTube(
      fakeVideos(Promise.reject(new Error("nope")))
    );
    setVideoFallback(room, true);
    refuse();
    await Promise.resolve();
    await Promise.resolve();
    expect(room.state.phase.phase).toBe("lobby");
  });

  it("holds the host's play while fetching, and cancels on skip", () => {
    const videos = fakeVideos(new Promise(() => {}));
    const { room, refuse } = singingYouTube(videos);
    setVideoFallback(room, true);
    refuse();
    expect(playback(room, { actionId: "a1", action: "play" })).toMatchObject({
      ok: false,
    });
    expect(room.state.phase.clock?.rate).toBe(0);
    hostSkip(room);
    expect(videos.cancelled).toBe(1);
  });

  it("cancels and fails the song when the host switches it off", async () => {
    let reject: (e: Error) => void = () => {};
    const videos = fakeVideos(new Promise((_, r) => (reject = r)));
    videos.cancel = () => reject(new Error("Download cancelled"));
    const { room, refuse } = singingYouTube(videos);
    setVideoFallback(room, true);
    refuse();
    setVideoFallback(room, false);
    await new Promise(r => setTimeout(r, 0));
    expect(room.state.phase.phase).toBe("lobby");
  });

  it("clears the copies on request and when the party ends", () => {
    const videos = fakeVideos(new Promise(() => {}));
    const { room } = singingYouTube(videos);
    clearVideoCache(room);
    endParty(room, false);
    expect(videos.cleared).toBe(2);
  });
});

describe("GET /media/video", () => {
  it("serves a fetched copy whole or by range, and 404s anything else", async () => {
    vi.unstubAllGlobals();
    const dir = mkdtempSync(join(tmpdir(), "videos-"));
    writeFileSync(join(dir, `${ID}.mp4`), Buffer.from("0123456789"));
    const server = createHttpServer({
      local: () => [],
      videoPath: file => (file === `${ID}.mp4` ? join(dir, file) : null),
    });
    await new Promise<void>(r => server.listen(0, r));
    const base = `http://localhost:${(server.address() as AddressInfo).port}/media/video/`;
    try {
      const whole = await fetch(`${base}${ID}.mp4`);
      expect(whole.status).toBe(200);
      expect(whole.headers.get("content-type")).toBe("video/mp4");
      expect(await whole.text()).toBe("0123456789");
      const part = await fetch(`${base}${ID}.mp4`, {
        headers: { range: "bytes=2-4" },
      });
      expect(part.status).toBe(206);
      expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
      expect(await part.text()).toBe("234");
      const bad = await fetch(`${base}${ID}.mp4`, {
        headers: { range: "bytes=50-" },
      });
      expect(bad.status).toBe(416);
      expect((await fetch(`${base}AAAAAAAAAAA.mp4`)).status).toBe(404);
      // An empty file, and one deleted after it was found.
      writeFileSync(join(dir, `${ID}.mp4`), "");
      const empty = await fetch(`${base}${ID}.mp4`);
      expect([empty.status, await empty.text()]).toEqual([200, ""]);
      rmSync(join(dir, `${ID}.mp4`));
      expect((await fetch(`${base}${ID}.mp4`)).status).toBe(404);
    } finally {
      await new Promise(r => server.close(r));
    }
  });
});

describe("force yt-dlp", () => {
  function forced(videos: VideoFetcher) {
    const ctx = makeRoom();
    (ctx.room.deps as { videos?: VideoFetcher }).videos = videos;
    setForceYtdlp(ctx.room, true);
    addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
    ctx.clock.advance(15_000);
    return ctx;
  }

  it("fetches every YouTube song as it starts, without a refusal", async () => {
    const videos = fakeVideos(Promise.resolve(`${ID}.mp4`));
    const { room, db } = forced(videos);
    expect(room.state.phase.phase).toBe("song");
    expect(videos.fetch).toHaveBeenCalledWith(VIDEO_YT.sourceId);
    expect(room.state.download?.status).toBe("fetching");
    expect(room.state.phase.clock?.rate).toBe(0);
    await Promise.resolve();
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
    await Promise.resolve();
    expect(ctx.room.state.download?.status).toBe("ready");
    ctx.clock.advance(15_000);
    expect(ctx.room.state.phase.phase).toBe("song");
    expect(ctx.room.state.phase.clock?.rate).toBe(1);
    expect(videos.fetch).toHaveBeenCalledTimes(1);
  });

  it("plays the song embedded when yt-dlp can't fetch it, and fails only if that fails too", async () => {
    const { room } = forced(fakeVideos(Promise.reject(new Error("nope"))));
    await Promise.resolve();
    await Promise.resolve();
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.download).toBeNull();
    expect(room.state.phase.clock).toMatchObject({
      anchorPositionSec: 0,
      rate: 1,
    });
    const itemId = room.state.phase.currentItemId!;
    playbackReport(room, {
      kind: "error",
      queueItemId: itemId,
      message: "The video's owner blocks playing it here",
    });
    expect(room.state.phase.phase).toBe("lobby");
  });

  it("plays the song embedded when the TV can't play the copy", async () => {
    const { room } = forced(fakeVideos(Promise.resolve(`${ID}.mp4`)));
    await Promise.resolve();
    expect(room.state.download?.status).toBe("ready");
    playbackReport(room, {
      kind: "error",
      queueItemId: room.state.phase.currentItemId!,
      message: "Can't decode",
    });
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.download).toBeNull();
  });
});
