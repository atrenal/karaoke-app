"use client";

import { useEffect, useState } from "react";
import { SONG_CATALOG, type SongListEntry } from "@karaoke/shared";
import { fetchSongList, languageName, songDetails } from "@/party/songlist";

const DEBOUNCE_MS = 250;
const PAGE = SONG_CATALOG.limitDefault;

type Filters = { lang: string | null; decade: number | null };

type Page = {
  songs: SongListEntry[];
  more: boolean;
  size: number;
  status: string;
};

/** Pages of songs for a query and filters; `more` loads the next page. */
function useSongPages(query: string, filters: Filters) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (offset: number, live: () => boolean = () => true) => {
    setBusy(true);
    return fetchSongList({ q: query, ...filters, limit: PAGE, offset })
      .then(result => {
        if (!live()) return;
        setPage(prev => ({
          ...result,
          songs:
            offset && prev ? [...prev.songs, ...result.songs] : result.songs,
        }));
        setError(null);
      })
      .catch(() => live() && setError("Couldn't load the song catalog."))
      .finally(() => live() && setBusy(false));
  };

  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () => void load(0, () => live),
      query ? DEBOUNCE_MS : 0
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // load reads query and filters, which are the dependencies.
  }, [query, filters.lang, filters.decade]);

  return { page, error, busy, more: () => load(page?.songs.length ?? 0) };
}

function Chip({
  label,
  active,
  onClick,
  testId,
}: {
  label: string;
  active: boolean;
  onClick(): void;
  testId: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${
        active
          ? "bg-purple-600 text-white"
          : "bg-white text-gray-700 border border-gray-300"
      }`}
    >
      {label}
    </button>
  );
}

function FilterBar({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange(f: Filters): void;
}) {
  const languages = [...SONG_CATALOG.featuredLanguages, "other"];
  return (
    <div className="space-y-2 px-4 py-3" data-testid="song-catalog-filters">
      <div className="flex gap-2 overflow-x-auto" aria-label="Language">
        <Chip
          testId="song-lang-all"
          label="All languages"
          active={!filters.lang}
          onClick={() => onChange({ ...filters, lang: null })}
        />
        {languages.map(code => (
          <Chip
            key={code}
            testId={`song-lang-${code}`}
            label={languageName(code)}
            active={filters.lang === code}
            onClick={() => onChange({ ...filters, lang: code })}
          />
        ))}
      </div>
      <div className="flex gap-2 overflow-x-auto" aria-label="Decade">
        <Chip
          testId="song-decade-all"
          label="Any year"
          active={!filters.decade}
          onClick={() => onChange({ ...filters, decade: null })}
        />
        {SONG_CATALOG.decades.map(d => (
          <Chip
            key={d}
            testId={`song-decade-${d}`}
            label={`${String(d).slice(2)}s`}
            active={filters.decade === d}
            onClick={() => onChange({ ...filters, decade: d })}
          />
        ))}
      </div>
    </div>
  );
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
          {song.title}
        </span>
        <span className="block truncate text-sm text-gray-600">
          {song.artist} · {songDetails(song)}
        </span>
      </button>
    </li>
  );
}

type Props = {
  /** Trimmed search box text: empty browses the most popular songs. */
  query: string;
  onPick(song: SongListEntry): void;
};

/** The song catalog: most popular first, filtered by language and decade. */
export function SongCatalog({ query, onPick }: Props) {
  const [filters, setFilters] = useState<Filters>({ lang: null, decade: null });
  const { page, error, busy, more } = useSongPages(query, filters);
  if (page && page.status !== "ready" && page.status !== "loading") return null;
  return (
    <section data-testid="song-catalog" className="pt-2">
      <h2 className="px-4 pb-1 pt-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
        {query ? "In the song catalog" : "Browse popular songs"}
        {page?.status === "ready" && !query && (
          <span className="ml-1 font-normal normal-case">
            ({page.size.toLocaleString()} songs)
          </span>
        )}
      </h2>
      <FilterBar filters={filters} onChange={setFilters} />
      {page?.status === "loading" && (
        <p data-testid="song-catalog-loading" className="p-4 text-gray-500">
          The song catalog is still loading on the server. Try again in a
          minute.
        </p>
      )}
      {error && (
        <p role="alert" className="p-4 text-red-700">
          {error}
        </p>
      )}
      {page?.status === "ready" && (
        <ul data-testid="catalog-songs">
          {page.songs.length === 0 && (
            <li data-testid="catalog-empty" className="p-4 text-gray-500">
              No catalog songs match.
            </li>
          )}
          {page.songs.map(s => (
            <SongRow key={s.id} song={s} onPick={onPick} />
          ))}
        </ul>
      )}
      {page?.more && (
        <div className="p-4">
          <button
            type="button"
            data-testid="catalog-more"
            onClick={more}
            disabled={busy}
            className="w-full rounded-lg border border-purple-600 px-4 py-2 font-medium text-purple-700 disabled:opacity-60"
          >
            {busy ? "Loading…" : "Show more"}
          </button>
        </div>
      )}
    </section>
  );
}
