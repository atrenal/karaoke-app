// SQL for the song catalog index (songlist-import.ts builds it): browse by
// language and decade, word-prefix search, and substring search for CJK scripts.
import type { DatabaseSync } from "node:sqlite";
import {
  SONG_CATALOG,
  SongListEntrySchema,
  type SongListEntry,
  type SongListQuery,
} from "@karaoke/shared";
import { CJK } from "./songlist-import.ts";

export type SongPage = { songs: SongListEntry[]; more: boolean };

export type SongRow = {
  rank: number;
  id: string;
  title: string;
  artist: string;
  year: number | null;
  duration: number | null;
  language: string;
  popularity: number;
  genres: string;
  album: string;
  explicit: number;
};

const str = (value: unknown, max: number) => String(value ?? "").slice(0, max);
const num = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : null;

/** A row as a contract entry, or null when it can't be one (a damaged index). */
export function toEntry(row: SongRow): SongListEntry | null {
  const parsed = SongListEntrySchema.safeParse({
    id: str(row.id, 64),
    title: str(row.title, 500),
    artist: str(row.artist, 500),
    year: num(row.year),
    durationSec: num(row.duration),
    language: str(row.language, 8),
    popularity: Math.min(100, num(row.popularity) ?? 0),
    genres: str(row.genres, 1000)
      .split(";")
      .filter(Boolean)
      .slice(0, 10)
      .map(g => g.slice(0, 100)),
    album: str(row.album, 500),
    explicit: row.explicit === 1,
  });
  return parsed.success ? parsed.data : null;
}

/** Each word as a quoted prefix term, all required: `"queen"* "bohem"*`. */
export function ftsQuery(text: string): string {
  return text
    .split(/[\s\p{P}]+/u)
    .filter(Boolean)
    .map(word => `"${word.replace(/"/g, "")}"*`)
    .join(" ");
}

/** LIKE wildcards in a guest's query match literally. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, c => `\\${c}`);

type Plan = { from: string; where: string[]; params: (string | number)[] };

function textPlan(text: string): Plan | null {
  if (!text) return { from: "songs s", where: [], params: [] };
  if (CJK.test(text)) {
    // CROSS JOIN keeps the CJK songs as the outer loop, so a query never walks
    // the whole catalog. 3+ characters use the trigram index; shorter ones scan
    // only the CJK songs.
    const from = "songs_cjk c CROSS JOIN songs s ON s.rank = c.rowid";
    if ([...text].length >= 3) {
      return {
        from,
        where: ["songs_cjk MATCH ?"],
        params: [`"${text.replace(/"/g, '""')}"`],
      };
    }
    const like = `%${escapeLike(text)}%`;
    return {
      from,
      where: ["(c.title LIKE ? ESCAPE '\\' OR c.artist LIKE ? ESCAPE '\\')"],
      params: [like, like],
    };
  }
  const match = ftsQuery(text);
  if (!match) return null;
  return {
    from: "songs_fts f JOIN songs s ON s.rank = f.rowid",
    where: ["songs_fts MATCH ?"],
    params: [match],
  };
}

/** A page of songs, most popular first: browse (no q) or search. */
export function querySongs(db: DatabaseSync, query: SongListQuery): SongPage {
  const plan = textPlan(query.q.trim());
  if (!plan) return { songs: [], more: false };
  if (query.lang === "other") {
    const chips = SONG_CATALOG.chipLanguages;
    plan.where.push(`s.language NOT IN (${chips.map(() => "?").join(", ")})`);
    plan.params.push(...chips);
  } else if (query.lang) {
    plan.where.push("s.language = ?");
    plan.params.push(query.lang);
  }
  if (query.decade !== undefined) {
    plan.where.push("s.decade = ?");
    plan.params.push(query.decade);
  }
  const sql = `SELECT s.* FROM ${plan.from}
    ${plan.where.length ? `WHERE ${plan.where.join(" AND ")}` : ""}
    ORDER BY s.rank LIMIT ? OFFSET ?`;
  const rows = db
    .prepare(sql)
    .all(...plan.params, query.limit + 1, query.offset) as SongRow[];
  return {
    songs: rows
      .slice(0, query.limit)
      .map(toEntry)
      .filter((e): e is SongListEntry => e !== null),
    more: rows.length > query.limit,
  };
}
