// Getting the next song's video ready before it's needed, with yt-dlp first on:
// - While a song plays (or its score shows), the next YouTube song downloads, so
//   its "up next" screen doesn't turn into a wait for the video.
// - The "up next" screen ends as soon as the song's video is ready (after a short
//   minimum), instead of always counting down the full bumper.
// - The cache keeps the host's number of played videos (5 by default), besides the
//   song on stage and the next one.
// - The download's progress goes into the snapshot for the TV's progress bar.
import { BUMPER_MIN_MS, ok, type Ack, type QueueItem } from "@karaoke/shared";
import type { VideoFetcher } from "../media/video-cache.ts";
import type { Room } from "./core.ts";
import { pendingItems } from "./queue-ops.ts";
import { META_KEYS } from "./types.ts";

/** The progress bar moves in steps this big, so a download doesn't flood clients. */
const PROGRESS_STEP = 0.02;

/** The video being prefetched, per room. Memory only. */
const prefetching = new WeakMap<Room, string>();
/** Fetchers whose progress a room already follows. */
const watched = new WeakSet<VideoFetcher>();

/** The song on stage (bumper or song) waits for its download. */
export function waitingForVideo(room: Room): boolean {
  const { download, phase } = room.state;
  return (
    download?.status === "fetching" &&
    download.queueItemId === phase.currentItemId
  );
}

/**
 * When the bumper ends: at its full length while the video downloads, else after
 * a short minimum. Room.schedule shows it as the bumper's endsAt (the countdown).
 */
export function bumperDeadline(room: Room): number {
  const { startedAt } = room.state.phase;
  const full = startedAt + room.state.durations.bumperMs;
  if (waitingForVideo(room)) return full;
  const minMs = room.deps.bumperMinMs ?? BUMPER_MIN_MS;
  return Math.min(full, startedAt + minMs);
}

/** The next song to play after the one on stage, if it's on YouTube. */
function nextYouTube(room: Room): QueueItem | null {
  const next = pendingItems(room.state.queue)[0];
  return next?.track.source === "youtube" ? next : null;
}

/** Video ids the cache must keep: the song on stage and the next one. */
function inUse(room: Room): string[] {
  return [room.current(), nextYouTube(room)].flatMap(item =>
    item?.track.source === "youtube" ? [item.track.sourceId] : []
  );
}

/** Deletes the oldest played videos beyond the host's number. */
export function trimCache(room: Room): void {
  room.deps.videos?.trim?.(room.state.videoCacheSongs, inUse(room));
}

/** Moves the song on stage's progress bar as its download moves on. */
export function watchProgress(room: Room): void {
  const videos = room.deps.videos;
  if (!videos?.onProgress || watched.has(videos)) return;
  watched.add(videos);
  videos.onProgress((videoId, fraction) => {
    const { download } = room.state;
    const item = room.current();
    if (!waitingForVideo(room) || item?.track.sourceId !== videoId) return;
    if (download?.status !== "fetching") return;
    const shown = download.progress ?? 0;
    if (fraction < 1 && fraction - shown < PROGRESS_STEP) return;
    room.state.download = { ...download, progress: fraction };
    room.changed();
  });
}

/** Whether nothing more urgent needs yt-dlp now. */
function idle(room: Room): boolean {
  const { phase } = room.state.phase;
  if (phase !== "song" && phase !== "score") return false;
  return !waitingForVideo(room);
}

/**
 * Starts downloading the next YouTube song while this one plays. Called on every
 * room change; does nothing unless yt-dlp first is on and yt-dlp is idle. A failed
 * prefetch is only logged: the song's bumper tries again.
 */
export function prefetchNext(room: Room): void {
  const videos = room.deps.videos;
  if (!room.state.forceYtdlp || !videos?.available || !idle(room)) return;
  const next = nextYouTube(room);
  const videoId = next?.track.sourceId;
  if (!videoId || prefetching.get(room) === videoId) return;
  prefetching.set(room, videoId);
  watchProgress(room);
  const done = () => {
    if (prefetching.get(room) === videoId) prefetching.delete(room);
  };
  videos.fetch(videoId).then(
    () => {
      done();
      trimCache(room);
    },
    (error: Error) => {
      done();
      room.deps.log?.(`[videos] Prefetch of ${videoId}: ${error.message}`);
    }
  );
}

/** Host only. How many played videos the cache keeps. */
export function setVideoCacheSongs(room: Room, songs: number): Ack<null> {
  room.state.videoCacheSongs = songs;
  room.deps.store.saveMeta(META_KEYS.videoCacheSongs, String(songs));
  trimCache(room);
  room.changed();
  return ok(null);
}
