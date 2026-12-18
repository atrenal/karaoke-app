"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftIcon,
  MagnifyingGlassIcon,
  PlayCircleIcon,
} from "@heroicons/react/24/outline";
import { CATALOG_SEARCH, type Track } from "@karaoke/shared";
import {
  groupByArtist,
  searchCatalog,
  type ArtistGroup,
} from "@/party/catalog";
import { isDemoTrack } from "@/party/demoSong";
import { filterTracks, sortSongs, sortsFor } from "@/party/sort";
import { SortButton, SortPanel, useSortChoice } from "./SortMenu";
import { TrackRow } from "./TrackRow";
import { AllSongs, SearchResults } from "./CatalogResults";

const DEBOUNCE_MS = 250;

/** Searches as you type; with no query, browses artists and their songs. */
function useCatalog(query: string) {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () => {
        searchCatalog(query)
          .then(found => {
            if (!live) return;
            setTracks(found);
            setError(null);
          })
          .catch(() => live && setError("Couldn't load songs. Try again."));
      },
      query ? DEBOUNCE_MS : 0
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return { tracks, error };
}

function ArtistList({
  artists,
  onPick,
}: {
  artists: ArtistGroup[];
  onPick(name: string): void;
}) {
  return (
    <ul data-testid="artist-results" className="divide-y divide-gray-100">
      {artists.map(a => (
        <li key={a.name}>
          <button
            type="button"
            data-testid="artist-item"
            onClick={() => onPick(a.name)}
            className="w-full text-left px-4 py-3 bg-white hover:bg-purple-50 focus:bg-purple-50"
          >
            <span className="font-medium text-gray-900">{a.name}</span>
            <span className="ml-2 text-sm text-gray-500">
              {a.tracks.length} {a.tracks.length === 1 ? "song" : "songs"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One tap to try the party: queues the demo song, which has real music and lyrics. */
function DemoSongCard({
  track,
  onAdd,
}: {
  track: Track;
  onAdd(t: Track): void;
}) {
  return (
    <div className="p-4">
      <button
        type="button"
        data-testid="demo-song-button"
        onClick={() => onAdd(track)}
        className="flex w-full items-center gap-3 rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 p-4 text-left text-white shadow focus:ring-4 focus:ring-purple-300"
      >
        <PlayCircleIcon className="h-10 w-10 shrink-0" aria-hidden />
        <span>
          <span className="block text-lg font-semibold">
            New here? Try the demo song
          </span>
          <span className="block text-sm text-purple-100">
            40 seconds with music and lyrics on the TV
          </span>
        </span>
      </button>
    </div>
  );
}

type CatalogBrowserProps = {
  onAdd(track: Track): void;
  /** The host switched on YouTube search without an API key. */
  keylessSearch?: boolean;
};

export function CatalogBrowser({
  onAdd,
  keylessSearch = false,
}: CatalogBrowserProps) {
  const [query, setQuery] = useState("");
  const [artist, setArtist] = useState<string | null>(null);
  const q = query.trim();
  const { tracks, error } = useCatalog(q);
  const sorting = useSortChoice();
  const { sort, filter } = sorting.choice;
  const shown = useMemo(
    () => sortSongs(filterTracks(tracks ?? [], filter), sort),
    [tracks, filter, sort]
  );
  const artists = useMemo(() => groupByArtist(shown), [shown]);
  const picked = artists.find(a => a.name === artist);
  const demo = q ? undefined : tracks?.find(isDemoTrack);
  /** Browsing with a song sort lists every song instead of the artists. */
  const flat = !q && sort !== "match" && sort !== "artist";

  return (
    <div className="pb-8">
      <div
        className={`flex gap-2 p-4 bg-white ${sorting.open ? "" : "border-b border-gray-200"}`}
      >
        <label className="relative block flex-1">
          <span className="sr-only">Search songs</span>
          <MagnifyingGlassIcon
            className="w-5 h-5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden
          />
          <input
            data-testid="search-input"
            type="search"
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setArtist(null);
            }}
            placeholder="Search songs, or paste a YouTube link"
            className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 text-gray-900 placeholder-gray-500"
            maxLength={CATALOG_SEARCH.queryMax}
          />
        </label>
        <SortButton
          open={sorting.open}
          active={sorting.active}
          onToggle={sorting.toggle}
        />
      </div>
      {sorting.open && (
        <SortPanel
          sorts={sortsFor(tracks ?? [])}
          value={sorting.choice}
          onChange={sorting.setChoice}
        />
      )}
      {error && (
        <p data-testid="search-error" role="alert" className="p-4 text-red-700">
          {error}
        </p>
      )}
      {!tracks && !error && <p className="p-4 text-gray-500">Loading songs…</p>}
      {tracks && q && (
        <SearchResults
          query={q}
          found={tracks.length}
          shown={shown}
          onAdd={onAdd}
          keyless={keylessSearch}
        />
      )}
      {demo && !picked && <DemoSongCard track={demo} onAdd={onAdd} />}
      {tracks && !q && !picked && !flat && (
        <ArtistList artists={artists} onPick={setArtist} />
      )}
      {tracks && flat && !picked && <AllSongs tracks={shown} onAdd={onAdd} />}
      {picked && (
        <section data-testid="artist-songs">
          <button
            type="button"
            data-testid="back-button"
            onClick={() => setArtist(null)}
            className="flex items-center gap-1 px-4 py-3 text-purple-700 font-medium"
          >
            <ArrowLeftIcon className="w-4 h-4" aria-hidden /> All artists
          </button>
          <h2 className="px-4 pb-2 text-lg font-semibold text-gray-900">
            {picked.name}
          </h2>
          <ul>
            {picked.tracks.map(t => (
              <TrackRow key={t.id} track={t} onAdd={onAdd} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
