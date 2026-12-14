// Reading the history table: GET /api/history pages, and one row for requeue-song.
import {
  HistoryEntrySchema,
  PARTY_RULES,
  type HistoryEntry,
  type HistoryPage,
} from "@karaoke/shared";
import type { Db } from "./db.ts";

type Row = {
  queue_item_id: string;
  track: string;
  guest_id: string;
  singer: string;
  ended_at: number;
  status: string;
  rating: string | null;
  cheers: number;
};

/** A stored row as the contract's entry, or null if it no longer parses. */
function entry(row: Row): HistoryEntry | null {
  try {
    const parsed = HistoryEntrySchema.safeParse({
      queueItemId: row.queue_item_id,
      track: JSON.parse(row.track),
      guestId: row.guest_id,
      singer: JSON.parse(row.singer),
      endedAt: row.ended_at,
      status: row.status,
      rating: row.rating === null ? null : JSON.parse(row.rating),
      cheers: row.cheers,
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** One finished song by its queue item id. */
export function findHistory(db: Db, queueItemId: string): HistoryEntry | null {
  const row = db
    .prepare("SELECT * FROM history WHERE queue_item_id = ?")
    .get(queueItemId) as Row | undefined;
  return row ? entry(row) : null;
}

/** Newest first; `before` is the previous page's nextBefore. */
export function readHistory(
  db: Db,
  limit: number = PARTY_RULES.historyPageDefault,
  before: number | null = null
): HistoryPage {
  const size = Math.max(1, Math.min(limit, PARTY_RULES.historyPageMax));
  const rows = db
    .prepare(
      `SELECT * FROM history WHERE ended_at < ?
       ORDER BY ended_at DESC, queue_item_id LIMIT ?`
    )
    .all(before ?? Number.MAX_SAFE_INTEGER, size + 1) as Row[];
  const more = rows.length > size;
  const page = rows.slice(0, size);
  return {
    entries: page.flatMap(r => entry(r) ?? []),
    nextBefore: more ? page[page.length - 1].ended_at : null,
  };
}
