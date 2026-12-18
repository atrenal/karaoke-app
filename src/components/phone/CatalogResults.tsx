"use client";

import type { Track } from "@karaoke/shared";
import { TrackRow } from "./TrackRow";
import { YouTubeSearch } from "./YouTubeSearch";

/**
 * The party's songs matching the query, sorted and filtered, then YouTube. With no
 * match, YouTube is the next thing the guest sees.
 */
export function SearchResults({
  query,
  found,
  shown,
  onAdd,
  keyless,
}: {
  query: string;
  /** Every match, before the filter. */
  found: number;
  shown: readonly Track[];
  onAdd(track: Track): void;
  keyless: boolean;
}) {
  return (
    <>
      <ul data-testid="search-results">
        {shown.length === 0 && (
          <li data-testid="no-results" className="px-4 pt-4 text-gray-500">
            {found === 0
              ? "Not in the party’s songs yet. Try YouTube:"
              : "No songs of that kind match. Try another filter, or YouTube:"}
          </li>
        )}
        {shown.map(t => (
          <TrackRow key={t.id} track={t} onAdd={onAdd} />
        ))}
      </ul>
      <YouTubeSearch
        key={query}
        query={query}
        onAdd={onAdd}
        keyless={keyless}
      />
    </>
  );
}

/** Every song in one sorted list, for browsing by name, year or length. */
export function AllSongs({
  tracks,
  onAdd,
}: {
  tracks: readonly Track[];
  onAdd(track: Track): void;
}) {
  return (
    <ul data-testid="all-songs">
      {tracks.map(t => (
        <TrackRow key={t.id} track={t} onAdd={onAdd} />
      ))}
    </ul>
  );
}
