// Picks the Party DJ's next song (room/auto-dj.ts): one like the song that just
// ended. Only YouTube songs have something real to follow with; the mock catalog's
// invented songs get nothing, so a party without YouTube songs stays quiet.
// Looks, in order, at:
// 1. YouTube's karaoke results for the seed's artist (the API key, or keyless
//    search when the host allows it; cached a day like any search),
// 2. the party's songbook: the same artist, then its most-added songs.
// The first song that isn't the seed and hasn't played lately wins.
import { CATALOG_SEARCH, type Track } from "@karaoke/shared";
import type { FindRelated } from "../room/types.ts";
import type { SourceAnswer } from "./youtube.ts";

/** Longer than this is a mix or a concert, not a song to sing along to. */
export const DJ_MAX_SEC = 10 * 60;
const SONGBOOK_LIMIT = 50;

export type RelatedSources = {
  youtube?: { search(query: string, max: number): Promise<SourceAnswer> };
  songbook?: { search(query: string, limit: number): Track[] };
  log?: (message: string) => void;
};

/** "Hello (Karaoke Version)" and "hello" are the same song to the DJ. */
const songKey = (track: Track) =>
  track.title
    .toLowerCase()
    .replace(/[([].*?[)\]]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** A song the DJ may play after `seed` and `played`. */
function freshness(seed: Track, played: readonly Track[]) {
  const all = [seed, ...played];
  const ids = new Set(all.map(t => t.id));
  const titles = new Set(all.map(songKey));
  return (track: Track) =>
    track.source === "youtube" &&
    track.durationSec <= DJ_MAX_SEC &&
    !ids.has(track.id) &&
    !titles.has(songKey(track));
}

async function youtubeResults(
  sources: RelatedSources,
  seed: Track
): Promise<Track[]> {
  if (!sources.youtube) return [];
  try {
    const answer = await sources.youtube.search(
      `${seed.artist} karaoke`,
      CATALOG_SEARCH.youtubeMax
    );
    return answer.tracks;
  } catch (error) {
    sources.log?.(`[dj] YouTube search failed: ${(error as Error).message}`);
    return [];
  }
}

export function createRelatedFinder(sources: RelatedSources): FindRelated {
  return async (seed, played) => {
    if (seed.source !== "youtube") return null;
    const fresh = freshness(seed, played);
    const online = (await youtubeResults(sources, seed)).find(fresh);
    if (online) return online;
    const songbook = sources.songbook;
    if (!songbook) return null;
    const local = [
      ...songbook.search(seed.artist, SONGBOOK_LIMIT),
      ...songbook.search("", SONGBOOK_LIMIT),
    ];
    return local.find(fresh) ?? null;
  };
}
