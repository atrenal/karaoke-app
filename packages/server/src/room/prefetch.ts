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
 * One prefetch per next song: it isn't tried again, after success or failure,
 * until the next song changes. Only one that another download cancelled (the
 * song on stage's own) is tried again, once yt-dlp is idle. Memory only.
 */
type Attempt = { videoId: string; settled: boolean; held: boolean };
const attempts = new WeakMap<Room, Attempt>();

/** The video the next prefetch should get, or null. */
function wanted(room: Room): string | null {
  if (!room.state.forceYtdlp || !room.deps.videos?.available) return null;
  if (room.state.phase.phase === "stopped") return null;
  return nextYouTube(room)?.track.sourceId ?? null;
}

/** Drops an attempt whose video isn't wanted any more, stopping its download. */
function dropStale(room: Room, target: string | null): void {
  const attempt = attempts.get(room);
  if (!attempt || attempt.videoId === target) return;
  attempts.delete(room);
  // The song on stage may now be using that download: never stop it.
  const onStage = room.current()?.track.sourceId === attempt.videoId;
  if (!attempt.settled && !onStage) room.deps.videos?.cancel(attempt.videoId);
}

function settle(room: Room, attempt: Attempt, error?: Error): void {
  attempt.settled = true;
  if (!error) return trimCache(room);
  room.deps.log?.(`[videos] Prefetch of ${attempt.videoId}: ${error.message}`);
  // Cut short by the stage's own download: try again once yt-dlp is free.
  const cut = /cancelled/i.test(error.message) && !attempt.held;
  if (cut && attempts.get(room) === attempt) attempts.delete(room);
}

/**
 * Starts downloading the next YouTube song while this one plays. Called on every
 * room change: it does nothing unless yt-dlp first is on, yt-dlp is idle and this
 * next song hasn't been tried. A failed prefetch is only logged: the song's
 * bumper tries again. A prefetch that stops being wanted is cancelled.
 */
export function prefetchNext(room: Room): void {
  const videos = room.deps.videos;
  if (!videos) return;
  const target = wanted(room);
  dropStale(room, target);
  if (!target || attempts.has(room) || !idle(room)) return;
  const attempt: Attempt = { videoId: target, settled: false, held: false };
  attempts.set(room, attempt);
  watchProgress(room);
  videos.fetch(target, { keep: inUse(room), background: true }).then(
    () => settle(room, attempt),
    (error: Error) => settle(room, attempt, error)
  );
}

/**
 * The host cleared the cache: the next song isn't fetched again in the
 * background, whether its prefetch was running or hadn't started yet.
 */
export function holdPrefetch(room: Room): void {
  const attempt = attempts.get(room);
  if (attempt) {
    attempt.held = true;
    return;
  }
  const videoId = wanted(room);
  if (videoId) attempts.set(room, { videoId, settled: true, held: true });
}

/** Video ids the size cap must keep while a download runs. */
export function keepForFetch(room: Room): string[] {
  return inUse(room);
}

/** Host only. How many played videos the cache keeps. */
export function setVideoCacheSongs(room: Room, songs: number): Ack<null> {
  room.state.videoCacheSongs = songs;
  room.deps.store.saveMeta(META_KEYS.videoCacheSongs, String(songs));
  trimCache(room);
  room.changed();
  return ok(null);
}
