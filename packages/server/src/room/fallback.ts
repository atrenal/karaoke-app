// The yt-dlp fallback (opt-in, off by default): when the main TV reports that
// YouTube refused a video, the server fetches it and the TV plays the file. The
// clock waits at 0 while it downloads. A file that fails too fails the song.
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

function ready(room: Room, itemId: string, file: string): void {
  if (!onStage(room, itemId)) return;
  room.state.download = {
    queueItemId: itemId,
    status: "ready",
    url: `/media/video/${file}`,
  };
  room.setClock({ anchorServerMs: room.now(), anchorPositionSec: 0, rate: 1 });
}

function failed(room: Room, itemId: string, error: Error): void {
  room.deps.log?.(`[videos] ${error.message}`);
  if (!onStage(room, itemId)) return;
  room.deps.store.atomic(() => room.finishCurrent("failed"));
}

/**
 * Called for a YouTube "error" report. Returns true if the fallback took the song
 * over (it then must not fail); false if the song should fail as before.
 */
export function tryFallback(room: Room, item: QueueItem): boolean {
  const videos = room.deps.videos;
  if (!room.state.videoFallback || !videos?.available) return false;
  if (item.track.source !== "youtube") return false;
  // The fetched file failed too: give up.
  if (room.state.download?.queueItemId === item.id) return false;
  room.state.download = { queueItemId: item.id, status: "fetching", url: null };
  room.setClock({ anchorServerMs: room.now(), anchorPositionSec: 0, rate: 0 });
  videos.fetch(item.track.sourceId).then(
    file => ready(room, item.id, file),
    (error: Error) => failed(room, item.id, error)
  );
  return true;
}

/** Host only. */
export function setVideoFallback(room: Room, on: boolean): Ack<null> {
  room.state.videoFallback = on;
  room.deps.store.saveMeta(META_KEYS.videoFallback, String(on));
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

/** Host only. The file of a song playing from it now stays. */
export function clearVideoCache(room: Room): Ack<null> {
  const { download, phase } = room.state;
  const playing =
    download?.queueItemId === phase.currentItemId ? download?.url : null;
  room.deps.videos?.clear(playing?.split("/").at(-1));
  room.changed();
  return ok(null);
}
