"use client";

import { useEffect, useRef, useState } from "react";
import { SONG_CATALOG, type SongListEntry } from "@karaoke/shared";
import {
  CATALOG_DEBOUNCE_MS,
  fetchSongList,
  songDetails,
} from "@/party/songlist";
import { SongFilters, describeFilters, type Filters } from "./SongFilters";

const PAGE = SONG_CATALOG.limitDefault;

type Page = {
  songs: SongListEntry[];
  more: boolean;
  size: number;
  status: string;
};

/**
 * Pages of songs for a query and filters. Each new query or filter starts a new
 * generation: answers from an older one are dropped, so a slow page never lands
 * on the wrong list, and "more" waits for the page before it.
 */
function useSongPages(query: string, filters: Filters) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  const load = (offset: number, gen: number) => {
    setBusy(true);
    setError(null);
    return fetchSongList({ q: query, ...filters, limit: PAGE, offset })
      .then(result => {
        if (gen !== generation.current) return;
        setPage(prev => ({
          ...result,
          songs:
            offset && prev ? [...prev.songs, ...result.songs] : result.songs,
        }));
      })
      .catch((e: Error) => {
        if (gen === generation.current) setError(e.message);
      })
      .finally(() => {
        if (gen === generation.current) setBusy(false);
      });
  };

  useEffect(() => {
    const gen = ++generation.current;
    setBusy(true);
    const timer = setTimeout(
      () => void load(0, gen),
      query ? CATALOG_DEBOUNCE_MS : 0
    );
    return () => clearTimeout(timer);
    // load reads query and filters, which are the dependencies.
  }, [query, filters.lang, filters.decade]);

  const loaded = page?.songs.length ?? 0;
  return {
    page,
    error,
    busy,
    /** Next page; nothing while one is loading. */
    more: () => {
      if (!busy) void load(loaded, generation.current);
    },
    retry: () => void load(0, generation.current),
    /** Paging stops at the server's offset cap: search narrows instead. */
    capped: loaded + PAGE > SONG_CATALOG.offsetMax,
  };
}

function SongRow({
  song,
  onPick,
}: {
  song: SongListEntry;
  onPick(s: SongListEntry): void;
}) {
  return (
    <li className="border-b border-gray-100 bg-white">
      <button
        type="button"
        data-testid="catalog-song"
        onClick={() => onPick(song)}
        className="w-full px-4 py-3 text-left hover:bg-purple-50 focus:bg-purple-50"
      >
        <span className="block truncate font-medium text-gray-900">
          {song.explicit && (
            <span
              data-testid="catalog-explicit"
              title="Explicit"
              className="mr-1 rounded bg-gray-700 px-1 text-xs font-semibold text-white"
            >
              E
            </span>
          )}
          {song.title}
        </span>
        <span className="block truncate text-sm text-gray-600">
          {song.artist} · {songDetails(song)}
        </span>
      </button>
    </li>
  );
}

function Status({
  page,
  error,
  busy,
  retry,
}: Pick<ReturnType<typeof useSongPages>, "page" | "error" | "busy" | "retry">) {
  if (error) {
    return (
      <p role="alert" className="p-4 text-red-700">
        {error}{" "}
        <button
          type="button"
          data-testid="catalog-retry"
          onClick={retry}
          className="font-semibold underline"
        >
          Try again
        </button>
      </p>
    );
  }
  if (page?.status === "loading") {
    return (
      <p data-testid="song-catalog-loading" className="p-4 text-gray-500">
        The song catalog is still loading on the server.{" "}
        <button
          type="button"
          onClick={retry}
          className="font-semibold underline"
        >
          Check again
        </button>
      </p>
    );
  }
  if (busy && !page?.songs.length) {
    return (
      <p data-testid="catalog-busy" className="p-4 text-gray-500">
        Loading songs…
      </p>
    );
  }
  return null;
}

type Props = {
  /** Trimmed search box text: empty browses the most popular songs. */
  query: string;
  onPick(song: SongListEntry): void;
};

/** The song catalog: most popular first, filtered by language and decade. */
export function SongCatalog({ query, onPick }: Props) {
  const [filters, setFilters] = useState<Filters>({ lang: null, decade: null });
  const pages = useSongPages(query, filters);
  const { page, busy } = pages;
  if (page && (page.status === "off" || page.status === "missing")) return null;
  const filtered = query ? describeFilters(filters) : null;
  return (
    <section data-testid="song-catalog" className="pt-2" aria-busy={busy}>
      <h2 className="px-4 pb-1 pt-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
        {query ? "In the song catalog" : "Browse popular songs"}
        {page?.status === "ready" && !query && (
          <span className="ml-1 font-normal normal-case">
            ({page.size.toLocaleString()} songs)
          </span>
        )}
      </h2>
      <SongFilters filters={filters} onChange={setFilters} />
      {filtered && (
        <p
          data-testid="catalog-filtered"
          className="px-4 text-sm text-gray-600"
        >
          Only {filtered}.{" "}
          <button
            type="button"
            data-testid="catalog-clear-filters"
            onClick={() => setFilters({ lang: null, decade: null })}
            className="font-semibold text-purple-700 underline"
          >
            Search everything
          </button>
        </p>
      )}
      <Status {...pages} />
      {page?.status === "ready" && (
        <ul
          data-testid="catalog-songs"
          className={busy ? "pointer-events-none opacity-60" : ""}
        >
          {page.songs.length === 0 && !busy && (
            <li data-testid="catalog-empty" className="p-4 text-gray-500">
              No catalog songs match.
            </li>
          )}
          {page.songs.map(s => (
            <SongRow key={s.id} song={s} onPick={onPick} />
          ))}
        </ul>
      )}
      {page?.more && !pages.capped && (
        <div className="p-4">
          <button
            type="button"
            data-testid="catalog-more"
            onClick={pages.more}
            disabled={busy}
            className="w-full rounded-lg border border-purple-600 px-4 py-2 font-medium text-purple-700 disabled:opacity-60"
          >
            {busy ? "Loading…" : "Show more"}
          </button>
        </div>
      )}
      {page?.more && pages.capped && (
        <p data-testid="catalog-capped" className="p-4 text-sm text-gray-500">
          That&rsquo;s as far as the list goes. Search or pick a filter to find
          more.
        </p>
      )}
    </section>
  );
}
