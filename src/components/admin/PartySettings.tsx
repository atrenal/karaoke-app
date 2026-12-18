"use client";

import { useState } from "react";
import {
  CLIENT_EVENTS,
  PHASE_DURATIONS_MS,
  type ClientEvent,
  type RoomSnapshot,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

const CHOICES_SEC = [0, 3, 5, 8, 10, 15, 20, 30] as const;

/** The usual choices, plus the current value if it's another one (env, tests). */
export function secondChoices(currentMs: number): number[] {
  const current = Math.round(currentMs / 1000);
  const all = new Set<number>([...CHOICES_SEC, current]);
  return [...all].sort((a, b) => a - b);
}

/** An env length over the host's maximum is sent back capped, so a change isn't refused. */
const capped = (ms: number) => Math.min(ms, PHASE_DURATIONS_MS.max);

type Durations = { bumperMs: number | null; scoreMs: number | null };

function SecondsSelect(props: {
  id: string;
  label: string;
  valueMs: number;
  onChange(ms: number): void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 text-gray-700">
      <span>{props.label}</span>
      <select
        data-testid={props.id}
        value={Math.round(props.valueMs / 1000)}
        onChange={e => props.onChange(Number(e.target.value) * 1000)}
        className="rounded border border-gray-300 bg-white px-2 py-1 text-gray-900"
      >
        {secondChoices(props.valueMs).map(s => (
          <option key={s} value={s}>
            {s === 0 ? "Skip" : `${s} s`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The wait between songs: the "up next" screen and the score screen. */
export function SongGap({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const { bumperMs, scoreMs } = snapshot.durations;
  const send = async (next: Durations) => {
    const reply = await connection.act(CLIENT_EVENTS.setDurations, next);
    setError(reply.ok ? null : reply.message);
  };
  const toggle = async (event: ClientEvent, on: boolean) => {
    const reply = await connection.act(event, { on });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <section
      data-testid="song-gap"
      className="space-y-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <h2 className="font-semibold">Between songs</h2>
      <SecondsSelect
        id="bumper-seconds"
        label="Up next screen (at most)"
        valueMs={bumperMs}
        onChange={ms => send({ bumperMs: ms, scoreMs: capped(scoreMs) })}
      />
      <p className="text-sm text-gray-600">
        The next song starts as soon as its video is ready, after 3 seconds at
        least.
      </p>
      <SecondsSelect
        id="score-seconds"
        label="Score screen"
        valueMs={scoreMs}
        onChange={ms => send({ bumperMs: capped(bumperMs), scoreMs: ms })}
      />
      <label className="flex items-center justify-between gap-3 text-gray-700">
        <span>
          Music between songs
          <span className="block text-sm text-gray-500">
            The TV plays a DJ groove on the score and up next screens, then
            sweeps into the next song
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="gap-music-toggle"
          checked={snapshot.rules.gapMusic}
          onChange={e => toggle(CLIENT_EVENTS.setGapMusic, e.target.checked)}
          className="h-5 w-5 accent-purple-600"
        />
      </label>
      <label className="flex items-center justify-between gap-3 text-gray-700">
        <span>
          Autoplay
          <span className="block text-sm text-gray-500">
            Songs start by themselves after a restart or when added while
            stopped
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="autoplay-toggle"
          checked={snapshot.rules.autoplay}
          onChange={e => toggle(CLIENT_EVENTS.setAutoplay, e.target.checked)}
          className="h-5 w-5 accent-purple-600"
        />
      </label>
      <label className="flex items-center justify-between gap-3 text-gray-700">
        <span>
          Party DJ
          <span className="block text-sm text-gray-500">
            With autoplay on, when the queue runs out a YouTube song like the
            last one plays until someone adds a song (up to 10 in a row)
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="auto-dj-toggle"
          checked={snapshot.rules.autoDj}
          onChange={e => toggle(CLIENT_EVENTS.setAutoDj, e.target.checked)}
          className="h-5 w-5 accent-purple-600"
        />
      </label>
      <button
        type="button"
        data-testid="song-gap-reset"
        onClick={() => send({ bumperMs: null, scoreMs: null })}
        className="text-sm text-purple-700 underline"
      >
        Back to the server defaults
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}

/** The host's soundboard switch: off by default, takes effect right away. */
export function SoundboardSwitch({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const set = async (enabled: boolean) => {
    const reply = await connection.act(CLIENT_EVENTS.setSoundboard, {
      enabled,
    });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <section
      data-testid="soundboard-settings"
      className="space-y-2 rounded-lg bg-white p-4 text-gray-900"
    >
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block font-semibold">Soundboard</span>
          <span className="block text-sm text-gray-600">
            Guests can play applause, an air horn, a drum roll and a ba-dum-tss
            on the TV
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="soundboard-toggle"
          checked={snapshot.rules.soundboard}
          onChange={e => set(e.target.checked)}
          className="h-5 w-5 shrink-0 accent-purple-600"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}

/** Ends the party after a confirm step; it can't be undone. */
export function EndParty({ connection }: Pick<Props, "connection">) {
  const [confirming, setConfirming] = useState(false);
  const [newCode, setNewCode] = useState(true);
  const [result, setResult] = useState<string | null>(null);
  const end = async () => {
    const reply = await connection.act<{ roomCode: string }>(
      CLIENT_EVENTS.endParty,
      { newRoomCode: newCode }
    );
    setConfirming(false);
    setResult(
      reply.ok
        ? `Party ended. The next one uses room code ${reply.data.roomCode}.`
        : reply.message
    );
  };
  return (
    <section
      data-testid="end-party"
      className="space-y-3 rounded-lg bg-white p-4 text-gray-900"
    >
      {result && (
        <p data-testid="end-party-result" role="status">
          {result}
        </p>
      )}
      {!confirming ? (
        <button
          type="button"
          data-testid="end-party-button"
          onClick={() => setConfirming(true)}
          className="rounded-lg border border-red-300 px-4 py-2 font-semibold text-red-700"
        >
          End the party
        </button>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-gray-700">
            This stops the song, clears the queue and sends every phone to a
            &ldquo;party&rsquo;s over&rdquo; screen. History and scores stay.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="new-room-code"
              checked={newCode}
              onChange={e => setNewCode(e.target.checked)}
            />
            Start the next party with a new room code
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="confirm-end-party"
              onClick={end}
              className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white"
            >
              End it
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-lg border border-gray-300 px-4 py-2"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
