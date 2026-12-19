"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Track } from "@karaoke/shared";
import {
  searchYouTube,
  youtubeSearchEnabled,
  type YouTubeResult,
} from "@/party/catalog";
import { storedPartyTokens } from "@/party/browser";
import { youtubeSearchUrl } from "@/party/songlist";
import { TrackRow } from "./TrackRow";

type Props = {
  /** Trimmed search box text. The parent keys this component on it. */
  query: string;
  onAdd(track: Track): void;
  tokens?: () => string[];
  /** Search by name works without an API key (the host switched yt-dlp on). */
  keyless?: boolean;
  /** Search right away, without the tap (a song picked from the catalog). */
  autoRun?: boolean;
  /** Shown instead of the paste-a-link hint when YouTube can't be searched. */
  hint?: ReactNode;
};

/** Looks like a pasted YouTube link (the server checks it properly). */
const LINK = /(^|[/.])(youtube\.com|youtu\.be|youtube-nocookie\.com)\/\S/i;
/** Just the link, from text the YouTube app shares around it ("Watch … https://…"). */
const LINK_TOKEN = /\S*(youtube\.com|youtu\.be|youtube-nocookie\.com)\/\S*/i;

/** An API key on the server, or keyless search switched on by the host. */
function useSearchEnabled(keyless = false): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    void youtubeSearchEnabled().then(on => live && setEnabled(on));
    return () => {
      live = false;
    };
  }, []);
  return enabled || keyless;
}

/** No search on this party: open YouTube, then paste the video's link back here. */
function YouTubeLinkOut({ query }: { query: string }) {
  const q = /karaoke/i.test(query) ? query : `${query} karaoke`;
  return (
    <div className="p-4">
      <a
        data-testid="youtube-open-link"
        href={youtubeSearchUrl(q)}
        target="_blank"
        rel="noopener noreferrer"
        className="block w-full rounded-lg bg-red-600 px-4 py-3 text-center font-semibold text-white hover:bg-red-700 focus:ring-4 focus:ring-red-300"
      >
        Search YouTube for “{query}”
      </a>
      <p data-testid="youtube-hint" className="pt-2 text-sm text-gray-500">
        Then copy the video’s link and paste it in the search box here. Paste a
        YouTube link any time to sing any karaoke video.
      </p>
    </div>
  );
}

/** Why there's no YouTube search here, and what to do instead. */
function SearchHint({ query, hint }: { query: string; hint?: ReactNode }) {
  return hint ?? <YouTubeLinkOut query={query} />;
}

/** Runs the search once, as soon as `ready` (a song picked from the catalog). */
function useAutoRun(
  autoRun: boolean | undefined,
  searchable: boolean,
  run: () => void
) {
  const [ran, setRan] = useState(false);
  const ready = Boolean(autoRun) && searchable;
  useEffect(() => {
    if (!ready || ran) return;
    setRan(true);
    run();
  }, [ready, ran, run]);
}

/**
 * YouTube results under the local ones. Each search spends the party's daily
 * quota, so it runs when the guest taps, never as they type.
 */
export function YouTubeSearch({
  query,
  onAdd,
  tokens = storedPartyTokens,
  keyless,
  autoRun,
  hint,
}: Props) {
  const [result, setResult] = useState<YouTubeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchable = useSearchEnabled(keyless);
  const isLink = LINK.test(query);

  const run = () => {
    setBusy(true);
    setError(null);
    searchYouTube(
      isLink ? (query.match(LINK_TOKEN)?.[0] ?? query) : query,
      tokens()
    )
      .then(setResult)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  useAutoRun(autoRun, searchable, run);

  if (!query) return null;
  if (!isLink && !searchable) return <SearchHint query={query} hint={hint} />;
  return (
    <section data-testid="youtube-search" className="pt-2">
      {!result && (
        <div className="p-4">
          <button
            type="button"
            data-testid="youtube-search-button"
            onClick={run}
            disabled={busy}
            className="w-full rounded-lg bg-red-600 px-4 py-3 font-semibold text-white hover:bg-red-700 focus:ring-4 focus:ring-red-300 disabled:opacity-60"
          >
            {busy
              ? "Searching YouTube…"
              : isLink
                ? "Find this YouTube video"
                : `Search YouTube for “${query}”`}
          </button>
        </div>
      )}
      {error && (
        <p
          data-testid="youtube-error"
          role="alert"
          className="px-4 pb-4 text-red-700"
        >
          {error}
        </p>
      )}
      {result?.notice && (
        <p
          data-testid="youtube-notice"
          role="status"
          className="mx-4 mb-2 rounded-lg bg-yellow-50 p-3 text-sm text-yellow-900"
        >
          {result.notice}{" "}
          <button
            type="button"
            data-testid="youtube-retry"
            onClick={run}
            disabled={busy}
            className="font-semibold underline"
          >
            Try again
          </button>
        </p>
      )}
      {result && (
        <>
          <h2 className="px-4 pb-1 pt-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
            {result.notice ? "Songs on this party" : "From YouTube"}
          </h2>
          <ul data-testid="youtube-results">
            {result.tracks.length === 0 && (
              <li className="p-4 text-gray-500">Nothing found</li>
            )}
            {result.tracks.map(t => (
              <TrackRow key={t.id} track={t} onAdd={onAdd} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
