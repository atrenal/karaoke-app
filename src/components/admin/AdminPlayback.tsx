"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { SpeakerWaveIcon, SpeakerXMarkIcon } from "@heroicons/react/24/outline";
import { positionAt, type RoomSnapshot } from "@karaoke/shared";
import { PlaybackButtons } from "@/components/host/PlaybackButtons";
import type { PartyConnection } from "@/party/connection";
import { formatDuration } from "@/party/format";
import { sendPlayback } from "@/party/host";

type Props = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  serverNow: number;
};

const PHASE_TEXT: Record<string, string> = {
  lobby: "Waiting for songs",
  bumper: "Up next on the TV",
  song: "Playing",
  score: "Showing the score",
  stopped: "Stopped",
};

/**
 * The seek slider's value. A drag only moves the thumb; letting go (the input's
 * native change event: mouse, touch or keys) sends the seek. Until the server's
 * clock moves, the thumb stays where it was let go instead of jumping back.
 */
function useSeekDrag(
  connection: PartyConnection,
  clockKey: string,
  input: RefObject<HTMLInputElement | null>,
  /** The slider is on the page (a song is playing). */
  shown: boolean
) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [held, setHeld] = useState<{ sec: number; clockKey: string } | null>(
    null
  );
  const latest = useRef({ dragging, clockKey });
  latest.current = { dragging, clockKey };
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const commit = () => {
      const sec = Number(el.value);
      setDragging(null);
      setHeld({ sec, clockKey: latest.current.clockKey });
      void sendPlayback(connection, { action: "seek", positionSec: sec }).then(
        reply => !reply.ok && setHeld(null)
      );
    };
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, [connection, input, shown]);
  const value = dragging ?? (held?.clockKey === clockKey ? held.sec : null);
  return { value, setDragging };
}

/** Drag to any point of the playing song; sent on release. */
export function Seek({ connection, snapshot, serverNow }: Props) {
  const item = snapshot.currentItem;
  const clock = snapshot.phase.clock;
  const input = useRef<HTMLInputElement>(null);
  const { value, setDragging } = useSeekDrag(
    connection,
    JSON.stringify(clock),
    input,
    Boolean(item && clock)
  );
  if (!item || !clock) return null;
  const duration = item.track.durationSec;
  const position = value ?? positionAt(clock, serverNow, duration);
  return (
    <label className="block text-sm">
      <span className="flex justify-between font-mono text-base">
        <span data-testid="playback-current-time">
          {formatDuration(position)}
        </span>
        <span data-testid="playback-duration">{formatDuration(duration)}</span>
      </span>
      <input
        ref={input}
        data-testid="seek-slider"
        type="range"
        min={0}
        max={Math.max(0, duration - 1)}
        step={1}
        value={Math.floor(position)}
        aria-label="Seek"
        onChange={e => setDragging(Number(e.target.value))}
        className="h-10 w-full cursor-pointer touch-none accent-purple-600"
      />
    </label>
  );
}

/**
 * The slider's level. Every change is sent at once. Until the server acks the
 * latest one, snapshots are only echoes of earlier changes, so they don't move the
 * slider back under the host's finger. A refused change snaps back to the server's.
 */
function useVolumeLevel(connection: PartyConnection, volume: number) {
  const [level, setLevel] = useState(volume);
  const latest = useRef(volume);
  latest.current = volume;
  const inFlight = useRef<number | null>(null);
  useEffect(() => {
    if (inFlight.current === null) setLevel(volume);
  }, [volume]);
  const change = (value: number) => {
    setLevel(value);
    inFlight.current = value;
    void sendPlayback(connection, { action: "volume", volume: value }).then(
      reply => {
        if (inFlight.current !== value) return;
        inFlight.current = null;
        if (!reply.ok) setLevel(latest.current);
      }
    );
  };
  return [level, change] as const;
}

function Volume({ connection, snapshot }: Omit<Props, "serverNow">) {
  const { volume, muted } = snapshot.phase;
  const [level, change] = useVolumeLevel(connection, volume);
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        data-testid="mute-button"
        aria-pressed={muted}
        aria-label={muted ? "Unmute the TV" : "Mute the TV"}
        onClick={() =>
          sendPlayback(connection, { action: "mute", muted: !muted })
        }
        className="rounded-full p-2 text-gray-700 focus:ring-2 focus:ring-purple-500"
      >
        {muted ? (
          <SpeakerXMarkIcon className="w-6 h-6" aria-hidden />
        ) : (
          <SpeakerWaveIcon className="w-6 h-6" aria-hidden />
        )}
      </button>
      <input
        data-testid="volume-slider"
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        aria-label="TV volume"
        onChange={e => change(Number(e.target.value))}
        className="flex-1"
      />
    </div>
  );
}

export function AdminPlayback({ connection, snapshot, serverNow }: Props) {
  const item = snapshot.currentItem;
  const paused = snapshot.phase.clock?.rate === 0;
  return (
    <section className="space-y-4 rounded-lg bg-white p-4">
      <div>
        <p
          data-testid="playback-status"
          className="text-sm uppercase tracking-wide text-gray-500"
        >
          {paused ? "Paused" : PHASE_TEXT[snapshot.phase.phase]}
        </p>
        {item && (
          <p
            data-testid="current-song-title"
            className="text-lg font-semibold text-gray-900"
          >
            {item.track.title} · {item.singer.name}
          </p>
        )}
      </div>
      <Seek connection={connection} snapshot={snapshot} serverNow={serverNow} />
      <PlaybackButtons connection={connection} snapshot={snapshot} />
      <Volume connection={connection} snapshot={snapshot} />
    </section>
  );
}
