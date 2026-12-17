// Playing YouTube songs from a yt-dlp copy instead of YouTube's embedded player.
// Two host settings, both off by default:
// - The fallback: when the main TV reports that YouTube refused a video, the
//   server fetches it and the TV plays the file. A copy that fails too fails the
//   song.
// - Force yt-dlp ("yt-dlp first"): every YouTube song is fetched as its bumper
//   starts. If yt-dlp can't fetch it, or the TV can't play the copy, the song
//   plays in YouTube's embedded player instead; only that failing too fails it.
// The clock waits at 0 while a song on stage downloads, and the host can't start
// it. The download is cancelled once the song leaves the stage (skip, stop, end
// of party).
import { ok, type Ack, type QueueItem } from "@karaoke/shared";
import type { Room } from "./core.ts";
import {
  holdPrefetch,
  keepForFetch,
  trimCache,
  watchProgress,
} from "./prefetch.ts";
import { META_KEYS } from "./types.ts";

/** The song on stage is still this item, singing. */
function onStage(room: Room, itemId: string): boolean {
  return (
    room.state.phase.phase === "song" &&
    room.state.phase.currentItemId === itemId
  );
}

/** This item is still up: in its bumper, or singing. */
function isUp(room: Room, itemId: string): boolean {
  const { phase, currentItemId } = room.state.phase;
  return (phase === "bumper" || phase === "song") && currentItemId === itemId;
}

/** The song on stage is waiting for its download. */
export function fetchingVideo(room: Room): boolean {
  const { download } = room.state;
  return download?.status === "fetching" && onStage(room, download.queueItemId);
}

/** The host allowed fetching with yt-dlp: the fallback, or force yt-dlp. */
function fetchingAllowed(room: Room): boolean {
  return room.state.videoFallback || room.state.forceYtdlp;
}

/** Plays a song on stage from 0 (after waiting for its download). */
function playFromStart(room: Room, itemId: string): void {
  if (!onStage(room, itemId)) return;
  room.setClock({ anchorServerMs: room.now(), anchorPositionSec: 0, rate: 1 });
}

/** yt-dlp couldn't give us this song: fail it, or play it embedded when forced. */
function giveUp(room: Room, itemId: string, forced: boolean, error: Error) {
  room.deps.log?.(`[videos] ${error.message}`);
  if (!isUp(room, itemId)) return;
  if (!forced) {
    if (onStage(room, itemId)) {
      room.deps.store.atomic(() => room.finishCurrent("failed"));
    }
    return;
  }
  room.deps.log?.("[videos] Playing it in YouTube's player instead");
  room.state.download = null;
  room.state.embedBackupItemId = itemId;
  room.schedule();
  room.changed();
  playFromStart(room, itemId);
}

function ready(room: Room, itemId: string, forced: boolean, file: string) {
  if (!fetchingAllowed(room)) {
    return giveUp(
      room,
      itemId,
      forced,
      new Error("Fetching with yt-dlp is off")
    );
  }
  if (!isUp(room, itemId)) return;
  room.state.download = {
    queueItemId: itemId,
    status: "ready",
    url: `/media/video/${file}`,
  };
  // A song in its bumper can start now (prefetch.ts, bumperDeadline).
  room.schedule();
  room.changed();
  trimCache(room);
  playFromStart(room, itemId);
}

/** Holds the clock of a song on stage at 0 while its download runs. */
function holdAtStart(room: Room, itemId: string): void {
  if (!onStage(room, itemId)) return;
  room.setClock({ anchorServerMs: room.now(), anchorPositionSec: 0, rate: 0 });
}

function startFetch(room: Room, item: QueueItem, forced: boolean): void {
  const videos = room.deps.videos!;
  const progress = videos.progressOf?.(item.track.sourceId) ?? 0;
  room.state.download = {
    queueItemId: item.id,
    status: "fetching",
    url: null,
    progress,
  };
  watchProgress(room);
  room.schedule();
  room.changed();
  holdAtStart(room, item.id);
  // Once the song leaves the stage, its download is no use: stop it (only it,
  // never a prefetch of the next song that has started since).
  const stopWatching = room.onChange(() => {
    if (isUp(room, item.id)) return;
    stopWatching();
    videos.cancel(item.track.sourceId);
  });
  videos.fetch(item.track.sourceId, { keep: keepForFetch(room) }).then(
    file => {
      stopWatching();
      ready(room, item.id, forced, file);
    },
    (error: Error) => {
      stopWatching();
      giveUp(room, item.id, forced, error);
    }
  );
}

/** yt-dlp can fetch this song: it's on YouTube and the server has yt-dlp. */
function fetchable(room: Room, item: QueueItem): boolean {
  return (
    item.track.source === "youtube" && Boolean(room.deps.videos?.available)
  );
}

/**
 * Called for a YouTube "error" report. Returns true if the song plays on (from a
 * copy, or embedded after its copy failed); false if it should fail as before.
 */
export function tryFallback(room: Room, item: QueueItem): boolean {
  // The embedded player was already the backup: give up.
  if (room.state.embedBackupItemId === item.id) return false;
  if (!fetchingAllowed(room) || !fetchable(room, item)) return false;
  const { download } = room.state;
  if (download?.queueItemId === item.id) {
    // Still fetching: the TV isn't playing anything that could have failed.
    if (download.status === "fetching") return true;
    // The TV couldn't play the copy: forced songs try the embed, others fail.
    if (!room.state.forceYtdlp) return false;
    giveUp(room, item.id, true, new Error("The TV couldn't play the copy"));
    return true;
  }
  startFetch(room, item, false);
  return true;
}

/**
 * Called as a song's bumper starts and as it starts singing. With force yt-dlp
 * on, a YouTube song is fetched before YouTube's player ever loads.
 */
export function fetchIfForced(room: Room, item: QueueItem): void {
  if (!room.state.forceYtdlp || !fetchable(room, item)) return;
  if (room.state.embedBackupItemId === item.id) return;
  const { download } = room.state;
  if (download?.queueItemId !== item.id) return startFetch(room, item, true);
  // Fetched since the bumper: wait for it if it isn't ready yet.
  if (download.status === "fetching") holdAtStart(room, item.id);
}

/**
 * Once neither setting allows fetching, a download in progress stops: its song
 * fails, or plays embedded if force yt-dlp was on when it started (giveUp).
 */
function cancelIfDisallowed(room: Room): void {
  if (!fetchingAllowed(room)) room.deps.videos?.cancel();
}

/** Host only. */
export function setVideoFallback(room: Room, on: boolean): Ack<null> {
  room.state.videoFallback = on;
  room.deps.store.saveMeta(META_KEYS.videoFallback, String(on));
  cancelIfDisallowed(room);
  room.changed();
  return ok(null);
}

/**
 * Host only. yt-dlp first: every YouTube song is fetched from its bumper on, with
 * YouTube's embedded player as the backup when yt-dlp or the copy fails.
 */
export function setForceYtdlp(room: Room, on: boolean): Ack<null> {
  room.state.forceYtdlp = on;
  room.deps.store.saveMeta(META_KEYS.forceYtdlp, String(on));
  cancelIfDisallowed(room);
  // A YouTube song in its bumper hasn't loaded anything yet: fetch it now.
  const item = room.current();
  if (on && item && room.state.phase.phase === "bumper")
    fetchIfForced(room, item);
  room.changed();
  return ok(null);
}

/** Host only. Guests search YouTube by name with yt-dlp when there's no API key. */
export function setKeylessSearch(room: Room, on: boolean): Ack<null> {
  room.state.keylessSearch = on;
  room.deps.store.saveMeta(META_KEYS.keylessSearch, String(on));
  room.changed();
  return ok(null);
}

/**
 * Host only. The file of a song playing from it now stays; a download in progress
 * is cancelled: its song fails, or plays embedded if force yt-dlp started it.
 */
export function clearVideoCache(room: Room): Ack<null> {
  const { download, phase } = room.state;
  const playing =
    download?.queueItemId === phase.currentItemId ? download?.url : null;
  // Clearing frees the disk: the next song isn't fetched again behind it.
  holdPrefetch(room);
  room.deps.videos?.clear(playing?.split("/").at(-1));
  room.changed();
  return ok(null);
}
