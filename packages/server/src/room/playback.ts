// Host playback controls, host skip, and the main TV's playback reports.
import {
  ERROR_CODES,
  fail,
  needsReanchor,
  ok,
  positionAt,
  type Ack,
  type Playback,
  type PlaybackReport,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { pendingItems } from "./queue-ops.ts";
import { META_KEYS } from "./types.ts";

const NOT_PLAYING = "Nothing is playing";

function play(room: Room): Ack<null> {
  const { phase, clock } = room.state.phase;
  if (phase === "bumper") room.startSong();
  else if (phase === "song" && clock?.rate === 0) {
    room.setClock({ ...clock, anchorServerMs: room.now(), rate: 1 });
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
    room.setClock({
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
  const last = Math.max(0, item.track.durationSec - 1);
  room.setClock({
    anchorServerMs: room.now(),
    anchorPositionSec: Math.min(positionSec, last),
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

/** Main TV only (checked by the gateway). Stale reports for other items are ignored. */
export function playbackReport(room: Room, report: PlaybackReport): Ack<null> {
  const { phase, clock, currentItemId } = room.state.phase;
  const item = room.current();
  if (
    phase !== "song" ||
    !clock ||
    !item ||
    report.queueItemId !== currentItemId
  ) {
    return ok(null);
  }
  if (report.kind === "ended") {
    room.finishCurrent("completed");
  } else if (report.kind === "error") {
    room.finishCurrent("host-skipped");
  } else if (clock.rate === 1) {
    const expected = positionAt(clock, room.now(), item.track.durationSec);
    if (needsReanchor(expected, report.positionSec)) {
      room.setClock({
        anchorServerMs: room.now(),
        anchorPositionSec: Math.min(report.positionSec, item.track.durationSec),
        rate: 1,
      });
    }
  }
  return ok(null);
}
