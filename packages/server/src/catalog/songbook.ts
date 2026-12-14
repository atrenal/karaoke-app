// The party's songbook: every YouTube video that joined the queue (most often a
// pasted link) is kept, so later guests find it by name in the normal song search,
// without the link and without a YouTube API key. Unlike the YouTube cache, it
// doesn't expire.
import type { Track } from "@karaoke/shared";
import type { Db } from "../store/db.ts";

const searchText = (track: Track) =>
  `${track.title} ${track.artist}`.toLowerCase();

/** LIKE wildcards in a guest's query match literally. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, c => `\\${c}`);

export class Songbook {
  private readonly db: Db;
  private readonly now: () => number;

  constructor(db: Db, now: () => number) {
    this.db = db;
    this.now = now;
  }

  /** A YouTube song joined the queue: keep it, counting how often. */
  remember(track: Track): void {
    if (track.source !== "youtube") return;
    this.db
      .prepare(
        `INSERT INTO songbook (id, track, search_text, times, last_added_at)
         VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET track = excluded.track,
           search_text = excluded.search_text, times = times + 1,
           last_added_at = excluded.last_added_at`
      )
      .run(track.id, JSON.stringify(track), searchText(track), this.now());
  }

  resolve(id: string): Track | undefined {
    const row = this.db
      .prepare("SELECT track FROM songbook WHERE id = ?")
      .get(id) as { track: string } | undefined;
    return row ? (JSON.parse(row.track) as Track) : undefined;
  }

  /** Every word of the query in the title or artist; most added, then newest first. */
  search(query: string, limit: number): Track[] {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const where = words.map(() => "search_text LIKE ? ESCAPE '\\'");
    const rows = this.db
      .prepare(
        `SELECT track FROM songbook
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY times DESC, last_added_at DESC LIMIT ?`
      )
      .all(...words.map(w => `%${escapeLike(w)}%`), limit) as {
      track: string;
    }[];
    return rows.map(r => JSON.parse(r.track) as Track);
  }
}
