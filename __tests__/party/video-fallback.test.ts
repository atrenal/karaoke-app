// @vitest-environment node
// The yt-dlp fallback: opt-in, only for videos YouTube refuses to play embedded.
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CONTRACT_VERSION, RoomSnapshotSchema } from "@karaoke/shared";
import {
  YtDlpCache,
  runCommand,
  type Run,
  type VideoFetcher,
} from "../../packages/server/src/media/video-cache.ts";
import { parseRange } from "../../packages/server/src/http/media.ts";
import { createHttpServer } from "../../packages/server/src/http/server.ts";
import {
  clearVideoCache,
  setVideoFallback,
} from "../../packages/server/src/room/fallback.ts";
import { playbackReport } from "../../packages/server/src/room/playback.ts";
import { endParty } from "../../packages/server/src/room/party-commands.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import { buildSnapshot } from "../../packages/server/src/room/snapshot.ts";
import { makeRoom, guest, VIDEO_YT } from "./helpers.ts";

const ID = "dQw4w9WgXcQ";

/** A fake yt-dlp: --version works, a download writes the file it was asked for. */
function fakeYtDlp(dir: string, ok = true) {
  const calls: string[][] = [];
  const run: Run = async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === "ffmpeg") return { code: 1, stderr: "" };
    if (args[0] === "--version" || args[0] === "-U")
      return { code: 0, stderr: "" };
    if (!ok) return { code: 1, stderr: "ERROR: Video unavailable" };
    const out = args[args.indexOf("-o") + 1].replace("%(ext)s", "mp4");
    writeFileSync(out, Buffer.alloc(1000));
    return { code: 0, stderr: "" };
  };
  return { run, calls };
}

describe("YtDlpCache", () => {
  it("downloads once, finds cached files, prunes to its cap and clears", async () => {
    const dir = mkdtempSync(join(tmpdir(), "videos-"));
    const yt = fakeYtDlp(dir);
    const cache = new YtDlpCache({
      dir,
      bin: "yt-dlp",
      maxBytes: 1500,
      run: yt.run,
    });
    await cache.probe();
    expect(cache.available).toBe(true);
    const [a, b] = await Promise.all([cache.fetch(ID), cache.fetch(ID)]);
    expect(a).toBe(`${ID}.mp4`);
    expect(b).toBe(a);
    expect(yt.calls.filter(c => c.includes("--no-playlist"))).toHaveLength(1);
    // Without ffmpeg, a single file with sound and picture.
    expect(yt.calls.at(-1)).toContain("b[ext=mp4]/b");
    expect(await cache.fetch(ID)).toBe(a);
    expect(cache.path(a)).toBe(join(dir, a));
    expect(cache.path("../etc.mp4")).toBeNull();
    expect(cache.bytes).toBe(1000);

    await cache.fetch("AAAAAAAAAAA"); // over the cap: the older file goes
    expect(readdirSync(dir)).toEqual(["AAAAAAAAAAA.mp4"]);
    cache.clear();
    expect(readdirSync(dir)).toEqual([]);
    expect(cache.bytes).toBe(0);
    await expect(cache.fetch("not an id")).rejects.toThrow();
  });

  it("reports yt-dlp's last error line, and is unavailable without yt-dlp", async () => {
    const dir = mkdtempSync(join(tmpdir(), "videos-"));
    const cache = new YtDlpCache({
      dir,
      bin: "yt-dlp",
      maxBytes: 1e9,
      run: fakeYtDlp(dir, false).run,
    });
    await expect(cache.fetch(ID)).rejects.toThrow("Video unavailable");
    const missing = new YtDlpCache({ dir, bin: "no-such-yt-dlp", maxBytes: 1 });
    await missing.probe();
    expect(missing.available).toBe(false);
    expect((await runCommand("no-such-binary-x", [], 1000)).code).toBe(-1);
  });
});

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
): VideoFetcher & { cleared: number } {
  return {
    available: true,
    bytes: 0,
    cleared: 0,
    fetch: vi.fn(() => result),
    path: () => null,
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
    } finally {
      await new Promise(r => server.close(r));
    }
  });
});
