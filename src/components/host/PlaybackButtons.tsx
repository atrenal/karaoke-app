"use client";

import { useState } from "react";
import {
  ArrowPathIcon,
  ForwardIcon,
  PauseIcon,
  PlayIcon,
  StopIcon,
} from "@heroicons/react/24/solid";
import type { Ack, RoomSnapshot } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { hostSkip, sendPlayback } from "@/party/host";
import { SkipVoteAgree } from "./SkipVoteAgree";

/** Playing means a song with its clock running; anything else offers Play. */
export function isPlaying(snapshot: RoomSnapshot): boolean {
  return snapshot.phase.phase === "song" && snapshot.phase.clock?.rate === 1;
}

type Props = {
  connection: PartyConnection;
  snapshot: RoomSnapshot;
  dark?: boolean;
};

export function PlaybackButtons({ connection, snapshot, dark = false }: Props) {
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<Ack<null>>) => {
    const reply = await action();
    setError(reply.ok ? null : reply.message);
  };
  const playing = isPlaying(snapshot);
  const button = `flex items-center gap-2 rounded-lg px-4 py-3 font-semibold focus:ring-2 focus:ring-purple-400 ${dark ? "bg-gray-800 text-white hover:bg-gray-700" : "bg-white text-gray-900 border border-gray-300 hover:bg-gray-50"}`;

  return (
    <div data-testid="playback-controls" className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="play-pause-button"
          className={button}
          onClick={() =>
            run(() =>
              sendPlayback(connection, { action: playing ? "pause" : "play" })
            )
          }
        >
          {playing ? (
            <PauseIcon className="w-5 h-5" aria-hidden />
          ) : (
            <PlayIcon className="w-5 h-5" aria-hidden />
          )}
          {playing ? "Pause" : "Play"}
        </button>
        {playing && (
          <button
            type="button"
            data-testid="tv-start-button"
            title="The TV's video didn't start? Make every TV try again."
            className={button}
            onClick={() =>
              run(() => sendPlayback(connection, { action: "play" }))
            }
          >
            <PlayIcon className="w-5 h-5" aria-hidden /> Start on TV
          </button>
        )}
        <button
          type="button"
          data-testid="restart-song-button"
          className={button}
          onClick={() =>
            run(() => sendPlayback(connection, { action: "restart" }))
          }
        >
          <ArrowPathIcon className="w-5 h-5" aria-hidden /> Restart
        </button>
        <button
          type="button"
          data-testid="skip-button"
          className={button}
          onClick={() => run(() => hostSkip(connection))}
        >
          <ForwardIcon className="w-5 h-5" aria-hidden /> Skip
        </button>
        <button
          type="button"
          data-testid="emergency-stop-button"
          className={`${button} text-red-600`}
          onClick={() =>
            run(() => sendPlayback(connection, { action: "stop" }))
          }
        >
          <StopIcon className="w-5 h-5" aria-hidden /> Stop
        </button>
      </div>
      <SkipVoteAgree
        connection={connection}
        snapshot={snapshot}
        dark={dark}
        onReply={reply => setError(reply.ok ? null : reply.message)}
      />
      {error && (
        <p
          data-testid="host-action-error"
          role="alert"
          className="text-sm text-red-500"
        >
          {error}
        </p>
      )}
    </div>
  );
}
