"use client";

import { useState } from "react";
import { CLIENT_EVENTS, type RoomSnapshot } from "@karaoke/shared";
import type { PartyConnection } from "@/party/connection";

type Props = { connection: PartyConnection; snapshot: RoomSnapshot };

/**
 * Guests browse and search the song catalog (popular songs by language and
 * decade): on by default, and only offered when the server has a catalog file.
 */
export function SongCatalogSwitch({ connection, snapshot }: Props) {
  const [error, setError] = useState<string | null>(null);
  const { songCatalog } = snapshot.rules;
  const set = async (on: boolean) => {
    const reply = await connection.act(CLIENT_EVENTS.setSongCatalog, { on });
    setError(reply.ok ? null : reply.message);
  };
  return (
    <section
      data-testid="song-catalog-settings"
      className="space-y-2 rounded-lg bg-white p-4 text-gray-900"
    >
      {songCatalog === "unavailable" ? (
        <>
          <h2 className="font-semibold">Song catalog</h2>
          <p
            data-testid="song-catalog-unavailable"
            className="text-sm text-gray-600"
          >
            This server has no song catalog file. Put songs.tsv (or
            songs.tsv.gz) next to the party database, or set SONG_CATALOG, and
            restart. See docs/SONG-CATALOG.md.
          </p>
        </>
      ) : (
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block font-semibold">Song catalog</span>
            <span className="block text-sm text-gray-600">
              Guests browse popular songs by language and decade, and search
              them by title or artist, then pick a karaoke video on YouTube
            </span>
          </span>
          <input
            type="checkbox"
            data-testid="song-catalog-toggle"
            checked={songCatalog === "on"}
            onChange={e => set(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-purple-600"
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
