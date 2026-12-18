// Suggestions under the search box while a guest types: catalog songs and artists
// that start with what they typed (the song catalog when it's on, otherwise the
// party's own catalog). Answers are cached per query, so backspacing doesn't refetch.
import { SONG_CATALOG, type SongListEntry, type Track } from "@karaoke/shared";
import { searchCatalog } from "./catalog";
import { catalogQuery, fetchSongList } from "./songlist";

export type Suggestion =
  | { kind: "song"; id: string; song: SongListEntry }
  | { kind: "artist"; id: string; name: string }
  | { kind: "track"; id: string; track: Track };

export const SUGGEST = {
  /** Songs shown. */
  songs: 5,
  /** Artist completions shown above the songs. */
  artists: 2,
  /**
   * Songs fetched: the catalog list's own page size, so with no filters on, the
   * list and the suggestions share one request (fetchSongList joins them).
   */
  fetch: SONG_CATALOG.limitDefault,
  cacheSize: 50,
} as const;

/** Han, kana (full and halfwidth) and Hangul: one character is a useful search. */
const CJK =
  /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u1100-\u11ff\uff66-\uff9f]/;

/** Lower case without accents: "Beyoncé" → "beyonce". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Words of a text, folded, split on spaces and punctuation. */
export function words(text: string): string[] {
  return fold(text)
    .split(/[\s\p{P}]+/u)
    .filter(Boolean);
}

/** Worth suggesting for: two letters (one for CJK), a catalog-sized query, no link. */
export function suggestable(query: string): boolean {
  const q = query.trim();
  if (catalogQuery(q) === null || /^www\./i.test(q)) return false;
  return q.length >= 2 || CJK.test(q);
}

/** Every typed word starts some word of the text ("que" → "Queen"). */
export function matchesPrefix(text: string, query: string): boolean {
  const have = words(text);
  return words(query).every(w => have.some(h => h.startsWith(w)));
}

/** The artist a song's credit starts with: the band, not the first guest. */
function leadArtist(
  artist: string,
  credits: ReadonlyMap<string, number>
): string {
  const credit = artist.split(/ (?:feat\.?|ft\.|featuring) /i)[0].trim();
  const parts = credit.split(", ");
  // "Earth, Wind & Fire" has commas of its own: take the shortest start of the
  // credit that other songs are credited to alone. "Queen, David Bowie" → "Queen".
  for (let n = 1; n <= parts.length; n++) {
    const name = parts.slice(0, n).join(", ");
    const own = n === parts.length && credit === artist.trim() ? 1 : 0;
    if ((credits.get(name.toLowerCase()) ?? 0) > own) return name;
  }
  return parts[0];
}

/** Artists the query completes, most popular first. */
export function artistCompletions(
  songs: readonly SongListEntry[],
  query: string,
  max: number = SUGGEST.artists
): string[] {
  const credits = new Map<string, number>();
  for (const s of songs) {
    const key = s.artist.trim().toLowerCase();
    credits.set(key, (credits.get(key) ?? 0) + 1);
  }
  const typed = fold(query.trim());
  const found = new Map<string, string>();
  for (const song of songs) {
    const name = leadArtist(song.artist, credits);
    const key = fold(name);
    if (!name || found.has(key) || key === typed) continue;
    if (matchesPrefix(name, query)) found.set(key, name);
    if (found.size >= max) break;
  }
  return [...found.values()];
}

type Part = { text: string; match: boolean };

/** How much of a word the longest typed word covers (0 for none). */
function covered(piece: string, typed: readonly string[]): number {
  const folded = fold(piece);
  const hit = Math.max(
    0,
    ...typed.filter(w => folded.startsWith(w)).map(w => w.length)
  );
  // Folding can change the length (rare letters): then mark the whole word.
  return hit && folded.length !== piece.length ? piece.length : hit;
}

/** Splits text into parts, marking the ones that start with a typed word. */
export function highlight(text: string, query: string): Part[] {
  const typed = words(query);
  if (!typed.length) return [{ text, match: false }];
  const parts: Part[] = [];
  for (const piece of text.split(/(\s+)/)) {
    const n = covered(piece, typed);
    if (n) parts.push({ text: piece.slice(0, n), match: true });
    if (piece.length > n) parts.push({ text: piece.slice(n), match: false });
  }
  return parts;
}

/** The text a suggestion shows, for narrowing an older list as you type. */
export function suggestionText(s: Suggestion): string {
  if (s.kind === "artist") return s.name;
  if (s.kind === "song") return `${s.song.title} ${s.song.artist}`;
  return `${s.track.title} ${s.track.artist}`;
}

async function fromSongCatalog(query: string): Promise<Suggestion[] | null> {
  const page = await fetchSongList({ q: query, limit: SUGGEST.fetch });
  if (page.status !== "ready") return null;
  const artists = artistCompletions(page.songs, query).map(
    (name): Suggestion => ({ kind: "artist", id: `artist:${name}`, name })
  );
  const songs = page.songs
    .slice(0, SUGGEST.songs)
    .map((song): Suggestion => ({ kind: "song", id: `song:${song.id}`, song }));
  return [...artists, ...songs];
}

async function fromParty(query: string): Promise<Suggestion[]> {
  const tracks = await searchCatalog(query, SUGGEST.songs);
  return tracks.map(track => ({
    kind: "track",
    id: `track:${track.id}`,
    track,
  }));
}

const cache = new Map<string, Suggestion[]>();

/** Forget cached answers: on a new search box, and when the catalog switches. */
export function forgetSuggestions(): void {
  cache.clear();
}

function remember(key: string, found: Suggestion[]) {
  cache.set(key, found);
  if (cache.size > SUGGEST.cacheSize) {
    cache.delete(cache.keys().next().value as string);
  }
}

/**
 * Suggestions for a query: the song catalog when it's on and ready, else the
 * party's own. A stand-in answer (the catalog is still indexing) isn't cached, so
 * the catalog's own answers show as soon as it's ready.
 */
export async function fetchSuggestions(
  query: string,
  songCatalog: boolean
): Promise<Suggestion[]> {
  const q = query.trim();
  const key = `${songCatalog ? "c" : "p"}:${fold(q)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const fromCatalog = songCatalog ? await fromSongCatalog(q) : null;
  if (fromCatalog) {
    remember(key, fromCatalog);
    return fromCatalog;
  }
  const found = await fromParty(q);
  if (!songCatalog) remember(key, found);
  return found;
}
