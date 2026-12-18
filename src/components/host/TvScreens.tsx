"use client";

import { useState } from "react";
import {
  CLIENT_EVENTS,
  type RoomSnapshot,
  type TvScreen,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

function TvRow({
  tv,
  onMakeMain,
}: {
  tv: TvScreen;
  onMakeMain(tv: TvScreen): void;
}) {
  const main = tv.role === "main";
  return (
    <li
      data-testid="tv-row"
      data-tv-number={tv.number}
      className="flex items-center gap-3 py-2"
    >
      <span aria-hidden>📺</span>
      <span className="flex-1 font-medium">
        TV {tv.number}
        {tv.you && <span className="text-gray-500"> (this screen)</span>}
      </span>
      {main ? (
        <span
          data-testid="tv-main-label"
          className="rounded bg-purple-100 px-2 py-1 text-sm font-medium text-purple-800"
        >
          Main, with sound
        </span>
      ) : (
        <>
          <span className="text-sm text-gray-500">Mirror (muted)</span>
          <button
            type="button"
            data-testid={tv.you ? "tv-claim-button" : "tv-make-main"}
            onClick={() => onMakeMain(tv)}
            className="rounded-lg bg-purple-600 px-3 py-1 text-sm font-semibold text-white focus:ring-2 focus:ring-purple-400"
          >
            Make main
          </button>
        </>
      )}
    </li>
  );
}

/**
 * Host only: every connected TV, and which one is main (plays the sound and
 * reports playback). The others mirror it muted; "Make main" swaps them.
 */
export function TvScreens({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const makeMain = async (tv: TvScreen) => {
    const reply = await connection.act(CLIENT_EVENTS.tvClaim, { tvId: tv.id });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <section
      data-testid="tv-screens"
      className="space-y-2 rounded-lg bg-white p-4 text-gray-900"
    >
      <h2 className="font-semibold">TV screens</h2>
      {snapshot.tvs.length === 0 ? (
        <p data-testid="tv-screens-empty" className="text-gray-500">
          No TV is connected. Open the TV screen to start the show.
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {snapshot.tvs.map(tv => (
            <TvRow key={tv.id} tv={tv} onMakeMain={makeMain} />
          ))}
        </ul>
      )}
      {snapshot.tvs.length > 1 && (
        <p className="text-sm text-gray-500">
          Each TV shows its number in the top corner.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
