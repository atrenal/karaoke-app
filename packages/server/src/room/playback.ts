// Host playback controls, host skip, and the main TV's playback reports.
import {
  ERROR_CODES,
  clampSeek,
  fail,
  hasEstimatedLength,
  needsReanchor,
  ok,
  positionAt,
  type Ack,
  type Playback,
  type Clock as PlaybackClock,
  type PlaybackReport,
  type QueueItem,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { fetchingVideo, tryFallback } from "./fallback.ts";
import { pendingItems } from "./queue-ops.ts";
import { META_KEYS } from "./types.ts";

const NOT_PLAYING = "Nothing is playing";
const MOVES_CLOCK = new Set<Playback["action"]>(["play", "restart", "seek"]);

/**
 * A YouTube song isn't ended on its deadline while the main TV reported, this
 * recently, that its video is still inside its length (it reports every 2 s).
 */
export const TV_PLAYING_GRACE_MS = 10_000;
/**
 * After the host moves the clock, the TV's reports are ignored this long for
 * drift: one sent before it heard about the seek would undo it.
 */
export const HOST_SEEK_SETTLE_MS = 3_000;

function hostMoved(room: Room, clock: PlaybackClock) {
  room.hostClockAt = room.now();
  room.setClock(clock);
}

function play(room: Room): Ack<null> {
  const { phase, clock } = room.state.phase;
  if (phase === "bumper") room.startSong();
  else if (phase === "song" && clock) {
    // Also while playing: a new clock makes every TV start its video again, so
    // the host's phone can start one the TV's browser didn't.
    const item = room.current()!;
    const now = room.now();
    const at = positionAt(clock, now, item.track.durationSec);
    hostMoved(room, { anchorServerMs: now, anchorPositionSec: at, rate: 1 });
  } else if (phase === "lobby" || phase === "stopped") {
    if (pendingItems(room.state.queue).length === 0) {
      return fail(ERROR_CODES.INVALID_PHASE, "The queue is empty");
    }
    room.startNext();
  } else if (phase === "score") {
    return fail(ERROR_CODES.INVALID_PHASE, "Hang on, scores are coming in");
  }
  return ok(null);
}

function pause(room: Room): Ack<null> {
  return room.pauseIfPlaying()
    ? ok(null)
    : fail(ERROR_CODES.INVALID_PHASE, NOT_PLAYING);
}

function restart(room: Room): Ack<null> {
  const { phase } = room.state.phase;
  if (phase === "bumper") room.startSong();
  else if (phase === "song") {
    hostMoved(room, {
      anchorServerMs: room.now(),
      anchorPositionSec: 0,
      rate: 1,
    });
  } else return fail(ERROR_CODES.INVALID_PHASE, NOT_PLAYING);
  return ok(null);
}

function seek(room: Room, positionSec: number): Ack<null> {
  const { phase, clock } = room.state.phase;
  const item = room.current();
  if (phase !== "song" || !clock || !item) {
    return fail(ERROR_CODES.INVALID_PHASE, NOT_PLAYING);
  }
  hostMoved(room, {
    anchorServerMs: room.now(),
    anchorPositionSec: clampSeek(positionSec, item.track.durationSec),
    rate: clock.rate,
  });
  return ok(null);
}

function setOutput(room: Room, patch: { volume?: number; muted?: boolean }) {
  room.state.phase = { ...room.state.phase, ...patch };
  const { store } = room.deps;
  if (patch.volume !== undefined)
    store.saveMeta(META_KEYS.volume, String(patch.volume));
  if (patch.muted !== undefined)
    store.saveMeta(META_KEYS.muted, String(patch.muted));
  room.changed();
  return ok(null);
}

function stop(room: Room): Ack<null> {
  const { phase } = room.state.phase;
  if (phase !== "lobby" && phase !== "stopped") room.stop();
  return ok(null);
}

/** Host playback intent. Volume and mute work in any phase. */
export function playback(room: Room, command: Playback): Ack<null> {
  if (fetchingVideo(room) && MOVES_CLOCK.has(command.action)) {
    return fail(ERROR_CODES.INVALID_PHASE, "The video is still downloading");
  }
  switch (command.action) {
    case "play":
      return play(room);
    case "pause":
      return pause(room);
    case "restart":
      return restart(room);
    case "stop":
      return stop(room);
    case "seek":
      return seek(room, command.positionSec);
    case "volume":
      return setOutput(room, { volume: command.volume });
    case "mute":
      return setOutput(room, { muted: command.muted });
  }
}

/**
 * Host skip: ends the bumper or song now, unscored; cuts the score screen short;
 * when stopped, drops the song waiting at the front.
 */
export function hostSkip(room: Room): Ack<null> {
  const { phase } = room.state.phase;
  if (phase === "bumper" || phase === "song") {
    room.finishCurrent("host-skipped");
  } else if (phase === "score") {
    room.startNext();
  } else if (!(phase === "stopped" && room.dropFront())) {
    return fail(ERROR_CODES.INVALID_PHASE, "Nothing to skip");
  }
  return ok(null);
}

/**
 * A YouTube video found by link has only an estimated length until the TV's player
 * knows it. Returns the item with the corrected length. A real length only grows:
 * while an ad plays before the video, the player reports the ad's shorter length.
 */
function correctDuration(room: Room, item: QueueItem, durationSec?: number) {
  const known = item.track.durationSec;
  if (item.track.source !== "youtube" || durationSec === undefined) return item;
  if (Math.abs(durationSec - known) <= 1) return item;
  if (durationSec < known && !hasEstimatedLength(item.track)) return item;
  const fixed = { ...item, track: { ...item.track, durationSec } };
  room.saveQueue(room.state.queue.map(i => (i.id === item.id ? fixed : i)));
  return fixed;
}

/** Main TV only (checked by the gateway). Stale reports for other items are ignored. */
export function playbackReport(room: Room, report: PlaybackReport): Ack<null> {
  const { phase, clock, currentItemId } = room.state.phase;
  const current = room.current();
  if (
    phase !== "song" ||
    !clock ||
    !current ||
    report.queueItemId !== currentItemId
  ) {
    return ok(null);
  }
  if (report.kind === "ended") {
    room.finishCurrent("completed");
  } else if (report.kind === "error") {
    if (!tryFallback(room, current)) room.finishCurrent("failed");
  } else {
    progress(room, clock, current, report);
  }
  return ok(null);
}

/** Re-anchors on drift while playing, or when the song's length was corrected. */
function progress(
  room: Room,
  clock: PlaybackClock,
  current: QueueItem,
  report: Extract<PlaybackReport, { kind: "progress" }>
) {
  const item = correctDuration(room, current, report.durationSec);
  const duration = item.track.durationSec;
  // Past the known end (a live or over-long video on its estimate), a report must
  // not re-anchor, or it would push the end fallback out forever.
  const position = Math.min(report.positionSec, duration);
  if (report.positionSec < duration) {
    room.tvPlayingUntil = room.now() + TV_PLAYING_GRACE_MS;
    room.schedule();
  }
  const expected = positionAt(clock, room.now(), duration);
  const settling = room.now() - room.hostClockAt < HOST_SEEK_SETTLE_MS;
  const drifted =
    clock.rate === 1 && !settling && needsReanchor(expected, position);
  if (item === current && !drifted) return;
  room.setClock({
    anchorServerMs: room.now(),
    anchorPositionSec: position,
    rate: clock.rate,
  });
}
