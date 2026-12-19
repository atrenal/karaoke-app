"use client";

import {
  CLIENT_EVENTS,
  type RoomSnapshot,
  type TvScreen,
} from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";
import { ConfirmButton } from "./ConfirmButton";
import { useHostAction } from "./useHostAction";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

const SMALL =
  "rounded-lg px-3 py-1 text-sm font-semibold focus:ring-2 focus:ring-purple-400";

type RowActions = {
  makeMain(tv: TvScreen): void;
  identify(tv: TvScreen): void;
  remove(tv: TvScreen): void;
};

function TvRow({ tv, actions }: { tv: TvScreen; actions: RowActions }) {
  const main = tv.role === "main";
  return (
    <li
      data-testid="tv-row"
      data-tv-number={tv.number}
      className="flex flex-wrap items-center gap-2 py-2"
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
          🔊 Plays the sound
        </span>
      ) : (
        <>
          <span className="text-sm text-gray-500">Muted</span>
          <button
            type="button"
            data-testid={tv.you ? "tv-claim-button" : "tv-make-main"}
            onClick={() => actions.makeMain(tv)}
            className={`${SMALL} bg-purple-600 text-white`}
          >
            Play sound here
          </button>
        </>
      )}
      <button
        type="button"
        data-testid="tv-identify"
        onClick={() => actions.identify(tv)}
        className={`${SMALL} border border-gray-300 text-gray-700`}
      >
        Show number
      </button>
      {!tv.you && (
        <ConfirmButton
          testId="tv-kick"
          confirmLabel="Tap to disconnect"
          onConfirm={() => actions.remove(tv)}
        >
          Disconnect
        </ConfirmButton>
      )}
    </li>
  );
}

/**
 * Host only: every connected TV. The main one plays the sound and reports playback;
 * the others mirror it muted. "Play sound here" moves the sound, "Show number"
 * flashes a TV's number on it, and "Disconnect" removes a TV from the party.
 */
export function TvScreens({ connection, snapshot }: Props) {
  const { run, error } = useHostAction(connection);
  const actions: RowActions = {
    makeMain: tv => run(CLIENT_EVENTS.tvClaim, { tvId: tv.id }),
    identify: tv => run(CLIENT_EVENTS.identifyTv, { tvId: tv.id }),
    remove: tv => run(CLIENT_EVENTS.kickTv, { tvId: tv.id }),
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
            <TvRow key={tv.id} tv={tv} actions={actions} />
          ))}
        </ul>
      )}
      {snapshot.tvs.length > 1 && (
        <p className="text-sm text-gray-500">
          Each TV shows its number in the top corner. Only one TV plays the
          sound, so the room doesn&apos;t echo.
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

/**
 * On the playback tab, with more than one TV: which one plays the sound, as one
 * dropdown.
 */
export function SoundPicker({ connection, snapshot }: Props) {
  const { run, error } = useHostAction(connection);
  if (snapshot.tvs.length < 2) return null;
  const main = snapshot.tvs.find(t => t.role === "main");
  return (
    <section
      data-testid="sound-picker"
      className="flex flex-wrap items-center gap-3 rounded-lg bg-white p-4 text-gray-900"
    >
      <label htmlFor="sound-tv" className="font-semibold">
        🔊 Sound plays on
      </label>
      <select
        id="sound-tv"
        data-testid="sound-tv-select"
        value={main?.id ?? ""}
        onChange={e => run(CLIENT_EVENTS.tvClaim, { tvId: e.target.value })}
        className="rounded border border-gray-300 bg-white px-2 py-1"
      >
        {!main && <option value="">No TV yet</option>}
        {snapshot.tvs.map(tv => (
          <option key={tv.id} value={tv.id}>
            TV {tv.number}
            {tv.you ? " (this screen)" : ""}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="w-full text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
