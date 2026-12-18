"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftIcon,
  MagnifyingGlassIcon,
  PlayCircleIcon,
} from "@heroicons/react/24/outline";
import {
  CATALOG_SEARCH,
  type SongListEntry,
  type Track,
} from "@karaoke/shared";
import {
  groupByArtist,
  searchCatalog,
  type ArtistGroup,
} from "@/party/catalog";
import { isDemoTrack } from "@/party/demoSong";
import { catalogQuery } from "@/party/songlist";
import { SongCatalog } from "./SongCatalog";
import { SongPicker } from "./SongPicker";
import { TrackRow } from "./TrackRow";
import { YouTubeSearch } from "./YouTubeSearch";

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
  /** The party has a song catalog and the host has it on. */
  songCatalog?: boolean;
};

export function CatalogBrowser({
  onAdd,
  keylessSearch = false,
  songCatalog = false,
}: CatalogBrowserProps) {
  const [query, setQuery] = useState("");
  const [song, setSong] = useState<SongListEntry | null>(null);

  return (
    <div className="pb-8">
      <div className="p-4 bg-white border-b border-gray-200">
        <label className="relative block">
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
              setSong(null);
            }}
            placeholder="Search songs, or paste a YouTube link"
            className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 text-gray-900 placeholder-gray-500"
            maxLength={CATALOG_SEARCH.queryMax}
          />
        </label>
      </div>
      {song && (
        <SongPicker
          song={song}
          onAdd={onAdd}
          onBack={() => setSong(null)}
          keylessSearch={keylessSearch}
        />
      )}
      {/* Kept mounted under the picker, so Back returns to the same list. */}
      <div hidden={Boolean(song)}>
        <CatalogResults
          query={query.trim()}
          onAdd={onAdd}
          keylessSearch={keylessSearch}
          songCatalog={songCatalog}
          onPickSong={setSong}
        />
      </div>
    </div>
  );
}

type ResultsProps = {
  query: string;
  onAdd(track: Track): void;
  keylessSearch: boolean;
  songCatalog: boolean;
  onPickSong(song: SongListEntry): void;
};

function CatalogResults({
  query,
  onAdd,
  keylessSearch,
  songCatalog,
  onPickSong,
}: ResultsProps) {
  // The artist picked while browsing; a new query leaves it.
  const [pick, setPick] = useState<{ query: string; name: string } | null>(
    null
  );
  const { tracks, error } = useCatalog(query);
  const artists = useMemo(() => groupByArtist(tracks ?? []), [tracks]);
  const picked =
    pick?.query === query ? artists.find(a => a.name === pick.name) : undefined;
  const demo = query ? undefined : tracks?.find(isDemoTrack);
  const catalogText = catalogQuery(query);
  return (
    <>
      {error && (
        <p data-testid="search-error" role="alert" className="p-4 text-red-700">
          {error}
        </p>
      )}
      {!tracks && !error && <p className="p-4 text-gray-500">Loading songs…</p>}
      {tracks && query && (
        <ul data-testid="search-results">
          {tracks.length === 0 && (
            <li data-testid="no-results" className="p-4 text-gray-500">
              {songCatalog
                ? `No ready-to-play songs match “${query}”`
                : `No songs match “${query}”`}
            </li>
          )}
          {tracks.map(t => (
            <TrackRow key={t.id} track={t} onAdd={onAdd} />
          ))}
        </ul>
      )}
      {demo && !picked && <DemoSongCard track={demo} onAdd={onAdd} />}
      {songCatalog && !picked && catalogText !== null && (
        <SongCatalog query={catalogText} onPick={onPickSong} />
      )}
      {tracks && query && (
        <YouTubeSearch
          key={query}
          query={query}
          onAdd={onAdd}
          keyless={keylessSearch}
        />
      )}
      {tracks && !query && !picked && (
        <ArtistList
          artists={artists}
          onPick={name => setPick({ query, name })}
        />
      )}
      {picked && (
        <section data-testid="artist-songs">
          <button
            type="button"
            data-testid="back-button"
            onClick={() => setPick(null)}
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
    </>
  );
}
