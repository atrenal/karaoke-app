// @vitest-environment node
// Getting the next video ready: prefetch while a song plays, an "up next" screen
// that ends once the video is ready, download progress, and the cache's song limit.
import { describe, expect, it, vi } from "vitest";
import { RoomSnapshotSchema } from "@karaoke/shared";
import type { VideoFetcher } from "../../packages/server/src/media/video-cache.ts";
import {
  clearVideoCache,
  setForceYtdlp,
} from "../../packages/server/src/room/fallback.ts";
import { joinGuest } from "../../packages/server/src/room/guests.ts";
import { hostSkip, playback } from "../../packages/server/src/room/playback.ts";
import { setVideoCacheSongs } from "../../packages/server/src/room/prefetch.ts";
import {
  addSong,
  removeSong,
} from "../../packages/server/src/room/queue-commands.ts";
import { buildSnapshot } from "../../packages/server/src/room/snapshot.ts";
import { loadRoom } from "../../packages/server/src/store/repo.ts";
import {
  LONG,
  VIDEO_YT,
  VIDEO_YT2,
  guest,
  makeRoom,
  type RoomOptions,
} from "./helpers.ts";

const settle = () => new Promise(r => setTimeout(r, 0));

type Job = { resolve(file: string): void; reject(e: Error): void };

/** A fake yt-dlp whose downloads finish when the test says so. */
function fakeVideos() {
  const jobs = new Map<string, Job>();
  const promises = new Map<string, Promise<string>>();
  let listener: (id: string, f: number) => void = () => {};
  const videos = {
    available: true,
    bytes: 0,
    fetch: vi.fn((id: string) => {
      const known = promises.get(id);
      if (known) return known;
      const p = new Promise<string>((resolve, reject) =>
        jobs.set(id, { resolve, reject })
      );
      promises.set(id, p);
      return p;
    }),
    cancel: vi.fn(),
    path: () => null,
    clear: vi.fn(),
    trim: vi.fn(),
    progressOf: () => null,
    onProgress: (l: (id: string, f: number) => void) => (listener = l),
  } satisfies VideoFetcher;
  return {
    videos,
    finish: (id: string) => jobs.get(id)!.resolve(`${id}.mp4`),
    fail: (id: string, message: string) => {
      jobs.get(id)!.reject(new Error(message));
      promises.delete(id);
    },
    calls: () => videos.fetch.mock.calls.map(c => c[0]),
    progress: (id: string, f: number) => listener(id, f),
  };
}

function forcedRoom(options: RoomOptions = {}) {
  const ctx = makeRoom(options);
  const fake = fakeVideos();
  (ctx.room.deps as { videos?: VideoFetcher }).videos = fake.videos;
  setForceYtdlp(ctx.room, true);
  return { ...ctx, ...fake };
}

const viewer = {
  guestId: null,
  screen: "tv" as const,
  isHost: false,
  clientId: "tv",
};

describe("getting the next video ready", () => {
  it("downloads the next YouTube song while this one plays", async () => {
    const { room, clock, videos, finish } = forcedRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, VIDEO_YT.id);
    addSong(room, guest(room, "Bob"), VIDEO_YT2.id);
    // In the bumper, only the song on stage downloads.
    expect(videos.fetch.mock.calls.map(c => c[0])).toEqual(["abc123"]);
    finish("abc123");
    await settle();
    clock.advance(15_000);
    expect(room.state.phase.phase).toBe("song");
    expect(videos.fetch.mock.calls.map(c => c[0])).toContain("def456");
    finish("def456");
    await settle();
    expect(videos.trim).toHaveBeenCalledWith(5, ["abc123", "def456"]);
  });

  it("doesn't prefetch while the song on stage still downloads", () => {
    const { room, clock, videos } = forcedRoom();
    addSong(room, guest(room, "Alice"), VIDEO_YT.id);
    addSong(room, guest(room, "Bob"), VIDEO_YT2.id);
    clock.advance(15_000);
    expect(room.state.download?.status).toBe("fetching");
    expect(videos.fetch.mock.calls.map(c => c[0])).toEqual(["abc123"]);
  });

  it("ends the up-next screen once the video is ready, after a short minimum", async () => {
    const { room, clock, finish } = forcedRoom({ bumperMinMs: 3_000 });
    addSong(room, guest(room, "Alice"), VIDEO_YT.id);
    clock.advance(5_000);
    expect(room.state.phase.phase).toBe("bumper");
    finish("abc123");
    await settle();
    clock.advance(0);
    expect(room.state.phase.phase).toBe("song");
    expect(room.state.phase.clock?.rate).toBe(1);
  });

  it("starts a song that needs no download after the minimum", () => {
    const { room, clock } = makeRoom({ bumperMinMs: 3_000 });
    addSong(room, guest(room, "Alice"), LONG.id);
    clock.advance(2_999);
    expect(room.state.phase.phase).toBe("bumper");
    clock.advance(1);
    expect(room.state.phase.phase).toBe("song");
  });

  it("puts the download's progress in the snapshot", () => {
    const { room, clock, progress } = forcedRoom();
    addSong(room, guest(room, "Alice"), VIDEO_YT.id);
    clock.advance(15_000);
    progress("abc123", 0.01); // under one step: no new snapshot
    expect(room.state.download).toMatchObject({ progress: 0 });
    progress("abc123", 0.42);
    progress("other", 0.9);
    const snap = RoomSnapshotSchema.parse(
      buildSnapshot(room, viewer, 1, false)
    );
    expect(snap.download).toMatchObject({ status: "fetching", progress: 0.42 });
  });

  it("stores the host's number of cached songs and trims to it", () => {
    const { room, db, videos } = forcedRoom();
    expect(setVideoCacheSongs(room, 2).ok).toBe(true);
    expect(videos.trim).toHaveBeenCalledWith(2, []);
    expect(loadRoom(db).meta.videoCacheSongs).toBe(2);
    const snap = buildSnapshot(room, viewer, 1, false);
    expect(snap.rules.videoCacheSongs).toBe(2);
  });

  it("lets the host's Play start the video again while it plays", () => {
    const { room, clock } = makeRoom();
    addSong(room, guest(room, "Alice"), LONG.id);
    clock.advance(25_000);
    const before = room.state.phase.clock!;
    expect(playback(room, { actionId: "a", action: "play" }).ok).toBe(true);
    const after = room.state.phase.clock!;
    expect(after).not.toEqual(before);
    expect(after).toMatchObject({ anchorPositionSec: 10, rate: 1 });
  });

  /** Alice's song plays from its copy, Bob's is next and prefetching. */
  async function prefetching() {
    const ctx = forcedRoom();
    addSong(ctx.room, guest(ctx.room, "Alice"), VIDEO_YT.id);
    const bob = guest(ctx.room, "Bob");
    const added = addSong(ctx.room, bob, VIDEO_YT2.id);
    if (!added.ok) throw new Error(added.message);
    ctx.finish("abc123");
    await settle();
    ctx.clock.advance(15_000);
    expect(ctx.calls()).toEqual(["abc123", "def456"]);
    return { ...ctx, bob, bobItem: added.data.queueItemId };
  }

  it("doesn't retry a failed prefetch on every room change", async () => {
    const { room, calls, fail } = await prefetching();
    fail("def456", "ERROR: Video unavailable");
    await settle();
    joinGuest(room, { name: "Carol" });
    room.changed();
    expect(calls()).toEqual(["abc123", "def456"]);
  });

  it("tries again once the stage's own download cut it short", async () => {
    const { room, calls, fail } = await prefetching();
    fail("def456", "Download cancelled");
    await settle();
    room.changed();
    expect(calls()).toEqual(["abc123", "def456", "def456"]);
  });

  it("cancels a prefetch that's no longer wanted, but never the stage's download", async () => {
    const { room, videos, bob, bobItem } = await prefetching();
    removeSong(room, { guestId: bob, isHost: false }, bobItem);
    expect(videos.cancel).toHaveBeenCalledWith("def456");
    videos.cancel.mockClear();
    const again = addSong(room, bob, VIDEO_YT2.id);
    expect(again.ok).toBe(true);
    setForceYtdlp(room, false);
    expect(videos.cancel.mock.calls).toContainEqual(["def456"]);
  });

  it("leaves the download alone when the prefetched song goes on stage", async () => {
    const { room, clock, videos, finish } = await prefetching();
    videos.cancel.mockClear();
    // Alice's song ends and is scored; Bob's bumper starts.
    for (let s = 0; s < 300 && room.state.phase.phase !== "bumper"; s++)
      clock.advance(1_000);
    expect(room.current()?.track.sourceId).toBe("def456");
    expect(videos.cancel).not.toHaveBeenCalledWith("def456");
    finish("def456");
    await settle();
    expect(room.state.download?.status).toBe("ready");
  });

  it("doesn't fetch the next song again behind the host's Clear", async () => {
    const { room, calls, videos } = await prefetching();
    clearVideoCache(room);
    expect(videos.clear).toHaveBeenCalled();
    room.changed();
    expect(calls()).toEqual(["abc123", "def456"]);
  });

  it("a skip during the stage's download cancels only that download", () => {
    const { room, clock, videos } = forcedRoom();
    addSong(room, guest(room, "Alice"), VIDEO_YT.id);
    addSong(room, guest(room, "Bob"), VIDEO_YT2.id);
    clock.advance(15_000);
    expect(room.state.download?.status).toBe("fetching");
    hostSkip(room);
    expect(videos.cancel.mock.calls).toContainEqual(["abc123"]);
    expect(videos.cancel.mock.calls.every(c => c[0] !== undefined)).toBe(true);
    expect(videos.cancel.mock.calls).not.toContainEqual(["def456"]);
  });

  it("a Clear before any prefetch started isn't undone by one", async () => {
    const { room, clock, calls, finish } = forcedRoom();
    addSong(room, guest(room, "Alice"), VIDEO_YT.id);
    addSong(room, guest(room, "Bob"), VIDEO_YT2.id);
    finish("abc123");
    await settle();
    clearVideoCache(room); // during Alice's bumper: nothing prefetching yet
    clock.advance(15_000);
    expect(room.state.phase.phase).toBe("song");
    expect(calls()).not.toContain("def456");
  });
});
