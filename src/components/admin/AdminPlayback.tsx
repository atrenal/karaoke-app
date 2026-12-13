"use client";

import { useEffect, useState } from "react";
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

function Seek({ connection, snapshot, serverNow }: Props) {
  const item = snapshot.currentItem;
  const clock = snapshot.phase.clock;
  const [dragging, setDragging] = useState<number | null>(null);
  if (!item || !clock) return null;
  const duration = item.track.durationSec;
  const position = dragging ?? positionAt(clock, serverNow, duration);
  const commit = () => {
    if (dragging !== null)
      void sendPlayback(connection, { action: "seek", positionSec: dragging });
    setDragging(null);
  };
  return (
    <label className="block text-sm text-gray-700">
      <span className="flex justify-between">
        <span data-testid="playback-current-time">
          {formatDuration(position)}
        </span>
        <span data-testid="playback-duration">{formatDuration(duration)}</span>
      </span>
      <input
        data-testid="seek-slider"
        type="range"
        min={0}
        max={Math.max(0, duration - 1)}
        step={1}
        value={Math.floor(position)}
        aria-label="Seek"
        onChange={e => setDragging(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        className="w-full"
      />
    </label>
  );
}

function Volume({ connection, snapshot }: Omit<Props, "serverNow">) {
  const { volume, muted } = snapshot.phase;
  const [level, setLevel] = useState(volume);
  useEffect(() => setLevel(volume), [volume]);
  const commit = () =>
    void sendPlayback(connection, { action: "volume", volume: level });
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
        onChange={e => setLevel(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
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
