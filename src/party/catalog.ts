// Catalog search over REST. Results are validated against the contract, so a bad
// or stale server answer shows as an error rather than a broken screen.
import {
  CATALOG_SEARCH,
  CatalogSearchResultSchema,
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
