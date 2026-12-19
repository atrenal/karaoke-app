"use client";

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  MagnifyingGlassIcon,
  MusicalNoteIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import { CATALOG_SEARCH } from "@karaoke/shared";
import { CATALOG_DEBOUNCE_MS, songDetails } from "@/party/songlist";
import {
  fetchSuggestions,
  forgetSuggestions,
  highlight,
  matchesPrefix,
  suggestable,
  suggestionText,
  type Suggestion,
} from "@/party/suggest";

const LIST_ID = "search-suggestions";
const optionId = (i: number) => `${LIST_ID}-${i}`;

/** Moves through -1 (the box itself) and the n options, wrapping around. */
export function cycle(active: number, step: number, n: number): number {
  return ((((active + 1 + step) % (n + 1)) + n + 1) % (n + 1)) - 1;
}

/** Suggestions for what's typed, a moment after typing stops. */
function useSuggestions(query: string, songCatalog: boolean) {
  // A new box, or the host switched the catalog: earlier answers may be stale.
  useEffect(() => forgetSuggestions(), [songCatalog]);
  const [found, setFound] = useState<{ q: string; list: Suggestion[] }>({
    q: "",
    list: [],
  });
  useEffect(() => {
    if (!suggestable(query)) return;
    let live = true;
    const timer = setTimeout(() => {
      fetchSuggestions(query, songCatalog)
        .then(list => live && setFound({ q: query, list }))
        // Suggestions are a shortcut: the results below still show the error.
        .catch(() => live && setFound({ q: query, list: [] }));
    }, CATALOG_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, songCatalog]);
  if (!suggestable(query)) return [];
  if (found.q === query) return found.list;
  // Until the new answer lands, the older one narrows to what still matches.
  return found.list.filter(s => matchesPrefix(suggestionText(s), query));
}

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((part, i) =>
        part.match ? (
          <strong key={i} className="font-semibold text-purple-700">
            {part.text}
          </strong>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

function label(s: Suggestion): { title: string; detail: string } {
  if (s.kind === "artist") return { title: s.name, detail: "Artist" };
  if (s.kind === "song")
    return {
      title: s.song.title,
      detail: `${s.song.artist} · ${songDetails(s.song)}`,
    };
  return { title: s.track.title, detail: s.track.artist };
}

function Option({
  s,
  id,
  query,
  active,
  onPick,
}: {
  s: Suggestion;
  id: string;
  query: string;
  active: boolean;
  onPick(s: Suggestion): void;
}) {
  const { title, detail } = label(s);
  const Icon = s.kind === "artist" ? UserIcon : MusicalNoteIcon;
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      data-testid="search-suggestion"
      data-kind={s.kind}
      // Keeps focus in the box, so the keyboard stays up on phones.
      onMouseDown={e => e.preventDefault()}
      onClick={() => onPick(s)}
      className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${
        active ? "bg-purple-50" : "bg-white"
      }`}
    >
      <Icon className="h-5 w-5 shrink-0 text-gray-400" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-gray-900">
          <Marked text={title} query={query} />
        </span>
        <span className="block truncate text-xs text-gray-500">
          {s.kind === "song" ? <Marked text={detail} query={query} /> : detail}
        </span>
      </span>
    </li>
  );
}

type Props = {
  query: string;
  onQuery(query: string): void;
  /** Search the song catalog (on and ready) rather than the party's own. */
  songCatalog: boolean;
  /** A catalog song was picked: look for a karaoke video of it. */
  onPickSong(s: Extract<Suggestion, { kind: "song" }>["song"]): void;
  /** Beside the box (the sort button). */
  accessory?: ReactNode;
  /** Something sits right under the row (the sort panel): drop the border. */
  flush?: boolean;
};

/** The search box, with songs and artists suggested as you type. */
export function SearchBox({
  query,
  onQuery,
  songCatalog,
  onPickSong,
  accessory,
  flush = false,
}: Props) {
  const [open, setOpen] = useState(true);
  const [active, setActive] = useState(-1);
  const list = useSuggestions(query, songCatalog);
  const shown = open ? list : [];

  const type = (text: string) => {
    onQuery(text);
    setOpen(true);
    setActive(-1);
  };
  const pick = (s: Suggestion) => {
    // An artist narrows to their songs, so suggestions stay up for them.
    setOpen(s.kind === "artist");
    setActive(-1);
    if (s.kind === "song") {
      onPickSong(s.song);
    } else {
      // An artist or one of the party's songs: search for it.
      onQuery(s.kind === "artist" ? s.name : s.track.title);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!shown.length) return setOpen(true);
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive(cycle(active, step, shown.length));
    } else if (e.key === "Enter" && shown[active]) {
      e.preventDefault();
      pick(shown[active]);
    }
  };

  return (
    <div className={`p-4 bg-white ${flush ? "" : "border-b border-gray-200"}`}>
      <div className="flex gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">Search songs</span>
          <MagnifyingGlassIcon
            className="w-5 h-5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden
          />
          <input
            data-testid="search-input"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={shown.length > 0}
            aria-controls={LIST_ID}
            aria-activedescendant={shown[active] ? optionId(active) : undefined}
            autoComplete="off"
            value={query}
            onChange={e => type(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => setOpen(false)}
            onFocus={() => setOpen(true)}
            placeholder="Search songs, or paste a YouTube link"
            className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 text-gray-900 placeholder-gray-500"
            maxLength={CATALOG_SEARCH.queryMax}
          />
        </label>
        {accessory}
      </div>
      {shown.length > 0 && (
        <ul
          id={LIST_ID}
          role="listbox"
          aria-label="Suggestions"
          data-testid="search-suggestions"
          className="mt-2 divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 shadow-sm"
        >
          {shown.map((s, i) => (
            <Option
              key={s.id}
              id={optionId(i)}
              s={s}
              query={query}
              active={i === active}
              onPick={pick}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
