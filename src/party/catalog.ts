// Catalog search over REST. Results are validated against the contract, so a bad
// or stale server answer shows as an error rather than a broken screen.
import {
  CATALOG_SEARCH,
  CatalogSearchResultSchema,
  HistoryPageSchema,
  type HistoryPage,
  type Track,
} from "@karaoke/shared";

export async function searchCatalog(
  query: string,
  limit = CATALOG_SEARCH.limitMax,
  fetchImpl: typeof fetch = fetch
): Promise<Track[]> {
  const params = new URLSearchParams({ q: query.trim(), limit: String(limit) });
  const res = await fetchImpl(`/api/catalog/search?${params}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  return CatalogSearchResultSchema.parse(await res.json()).tracks;
}

export type ArtistGroup = { name: string; tracks: Track[] };

/** Artists in name order, each with their tracks in catalog order. */
export function groupByArtist(tracks: readonly Track[]): ArtistGroup[] {
  const groups = new Map<string, Track[]>();
  for (const track of tracks) {
    const name = track.artist || "Unknown artist";
    groups.set(name, [...(groups.get(name) ?? []), track]);
  }
  return [...groups]
    .map(([name, list]) => ({ name, tracks: list }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type YouTubeResult = { tracks: Track[]; notice: string | null };

/**
 * YouTube search (or a pasted link) through the party server, which needs this
 * device's guest or host token and spends quota, so it runs on a tap, not as you
 * type. Each stored token is tried in turn, so a stale one doesn't block a valid one.
 */
export async function searchYouTube(
  query: string,
  tokens: readonly string[],
  fetchImpl: typeof fetch = fetch
): Promise<YouTubeResult> {
  const params = new URLSearchParams({ q: query.trim(), source: "youtube" });
  let res: Response | null = null;
  for (const token of tokens.length ? tokens : [null]) {
    res = await fetchImpl(`/api/catalog/search?${params}`, {
      cache: "no-store",
      headers: token ? { [CATALOG_SEARCH.tokenHeader]: token } : {},
    });
    if (res.status !== 401) break;
  }
  const body: unknown = await res!.json().catch(() => null);
  if (!res!.ok) {
    const message = (body as { message?: unknown } | null)?.message;
    throw new Error(
      typeof message === "string" ? message : `Search failed (${res!.status})`
    );
  }
  const result = CatalogSearchResultSchema.parse(body);
  return { tracks: result.tracks, notice: result.notice ?? null };
}

let searchEnabled: Promise<boolean> | null = null;

/** Whether this party searches YouTube by name (an API key is set), asked once. */
export function youtubeSearchEnabled(
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  searchEnabled ??= fetchImpl("/api/config", { cache: "no-store" })
    .then(res => res.json())
    .then((body: { youtubeSearch?: unknown }) => body.youtubeSearch === true)
    .catch(() => false);
  return searchEnabled;
}

/** For tests. */
export function forgetYouTubeSearchEnabled(): void {
  searchEnabled = null;
}

/** The party's finished songs, newest first (GET /api/history). */
export async function fetchPartyHistory(
  limit = 30,
  fetchImpl: typeof fetch = fetch
): Promise<HistoryPage> {
  const res = await fetchImpl(`/api/history?limit=${limit}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`History failed (${res.status})`);
  return HistoryPageSchema.parse(await res.json());
}
