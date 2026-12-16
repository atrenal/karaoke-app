// The yt-dlp fallback (opt-in, off by default): when the main TV reports that
// YouTube refused a video, the server fetches it and the TV plays the file. With
// "force yt-dlp" on, every YouTube song is fetched as it starts instead. The
// clock waits at 0 while it downloads, and the host can't start it. The download
// is cancelled once the song leaves the stage (skip, stop, end of party) or the
// host switches the fallback off. A file that fails too fails the song.
import { ok, type Ack, type QueueItem } from "@karaoke/shared";
import type { Room } from "./core.ts";
import { META_KEYS } from "./types.ts";

/** The song on stage is still this item, singing. */
function onStage(room: Room, itemId: string): boolean {
  return (
    room.state.phase.phase === "song" &&
    room.state.phase.currentItemId === itemId
  );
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

function failed(room: Room, itemId: string, error: Error): void {
  room.deps.log?.(`[videos] ${error.message}`);
  if (!onStage(room, itemId)) return;
  room.deps.store.atomic(() => room.finishCurrent("failed"));
}

function ready(room: Room, itemId: string, file: string): void {
  if (!fetchingAllowed(room)) {
    return failed(room, itemId, new Error("Fetching with yt-dlp is off"));
  }
  if (!onStage(room, itemId)) return;
  room.state.download = {
    queueItemId: itemId,
    status: "ready",
    url: `/media/video/${file}`,
  };
  room.setClock({ anchorServerMs: room.now(), anchorPositionSec: 0, rate: 1 });
}

/**
 * Called for a YouTube "error" report. Returns true if the fallback took the song
 * over (it then must not fail); false if the song should fail as before.
 */
export function tryFallback(room: Room, item: QueueItem): boolean {
  const videos = room.deps.videos;
  if (!fetchingAllowed(room) || !videos?.available) return false;
  if (item.track.source !== "youtube") return false;
  // The fetched file failed too: give up.
  if (room.state.download?.queueItemId === item.id) return false;
  room.state.download = { queueItemId: item.id, status: "fetching", url: null };
  room.setClock({ anchorServerMs: room.now(), anchorPositionSec: 0, rate: 0 });
  // Once the song leaves the stage, its download is no use: stop it.
  const stopWatching = room.onChange(() => {
    if (onStage(room, item.id)) return;
    stopWatching();
    videos.cancel();
  });
  videos.fetch(item.track.sourceId).then(
    file => {
      stopWatching();
      ready(room, item.id, file);
    },
    (error: Error) => {
      stopWatching();
      failed(room, item.id, error);
    }
  );
  return true;
}

/**
 * Called as a song starts. With force yt-dlp on, a YouTube song is fetched right
 * away and never goes through YouTube's embedded player.
 */
export function fetchIfForced(room: Room, item: QueueItem): void {
  if (room.state.forceYtdlp) tryFallback(room, item);
}

/** Once neither setting allows fetching, a download in progress stops and its song fails. */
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

/** Host only. Every YouTube song plays from a yt-dlp copy, not the embed. */
export function setForceYtdlp(room: Room, on: boolean): Ack<null> {
  room.state.forceYtdlp = on;
  room.deps.store.saveMeta(META_KEYS.forceYtdlp, String(on));
  cancelIfDisallowed(room);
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
 * is cancelled, and its song fails.
 */
export function clearVideoCache(room: Room): Ack<null> {
  const { download, phase } = room.state;
  const playing =
    download?.queueItemId === phase.currentItemId ? download?.url : null;
  room.deps.videos?.clear(playing?.split("/").at(-1));
  room.changed();
  return ok(null);
}
