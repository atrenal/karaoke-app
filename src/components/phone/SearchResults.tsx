"use client";

import type { Track } from "@karaoke/shared";
import { TrackRow } from "./TrackRow";

function emptyText(found: number, songCatalog: boolean): string {
  if (found > 0) return "No songs of that kind match. Try another filter.";
  return songCatalog
    ? "No ready-to-play songs match. Try the catalog or YouTube below."
    : "Not in the party’s songs yet. Try YouTube:";
}

/** The party's songs matching the query, sorted and filtered. */
export function SearchResults({
  found,
  shown,
  onAdd,
  songCatalog,
}: {
  /** Every match, before the filter. */
  found: number;
  shown: readonly Track[];
  onAdd(track: Track): void;
  songCatalog: boolean;
}) {
  return (
    <ul data-testid="search-results">
      {shown.length === 0 && (
        <li data-testid="no-results" className="px-4 pt-4 text-gray-500">
          {emptyText(found, songCatalog)}
        </li>
      )}
      {shown.map(t => (
        <TrackRow key={t.id} track={t} onAdd={onAdd} />
      ))}
    </ul>
  );
}

/** Every song in one sorted list, for browsing by name or length. */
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
