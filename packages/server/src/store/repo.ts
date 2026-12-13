// Row <-> object mapping for the room. JSON columns hold contract shapes; they are
// re-validated on load so a hand-edited or stale database can't smuggle bad data in.
import {
  QueueItemSchema,
  normalizeAvatar,
  type HistoryEntry,
  type QueueItem,
} from "@karaoke/shared";
import { transaction, type Db } from "./db.ts";
import type { GuestRecord, MetaKey, RoomStore } from "../room/types.ts";

type GuestRow = {
  id: string;
  token_hash: string;
  name: string;
  avatar: string;
  color: string;
  joined_at: number;
  last_seen_at: number;
};

type QueueRow = {
  id: string;
  track: string;
  guest_id: string;
  singer: string;
  added_at: number;
  status: string;
};

export type LoadedRoom = {
  meta: Map<string, string>;
  guests: GuestRecord[];
  queue: QueueItem[];
};

export function loadRoom(db: Db): LoadedRoom {
  const meta = new Map<string, string>();
  for (const row of db.prepare("SELECT key, value FROM meta").all()) {
    const { key, value } = row as { key: string; value: string };
    meta.set(key, value);
  }
  const guests = (
    db.prepare("SELECT * FROM guests ORDER BY joined_at").all() as GuestRow[]
  ).map(guestFromRow);
  const queue = (
    db.prepare("SELECT * FROM queue_items ORDER BY pos").all() as QueueRow[]
  ).flatMap(itemFromRow);
  return { meta, guests, queue };
}

function guestFromRow(row: GuestRow): GuestRecord {
  return {
    id: row.id,
    tokenHash: row.token_hash,
    name: row.name,
    avatarEmoji: normalizeAvatar(row.avatar),
    color: row.color,
    joinedAt: row.joined_at,
    lastSeenAt: row.last_seen_at,
  };
}

/** Drops rows that no longer match the contract rather than failing the boot. */
function itemFromRow(row: QueueRow): QueueItem[] {
  const parsed = QueueItemSchema.safeParse({
    id: row.id,
    track: JSON.parse(row.track),
    guestId: row.guest_id,
    singer: JSON.parse(row.singer),
    addedAt: row.added_at,
    status: row.status,
  });
  return parsed.success ? [parsed.data] : [];
}

export function createRoomStore(db: Db): RoomStore {
  const upsertGuest = db.prepare(
    `INSERT INTO guests (id, token_hash, name, avatar, color, joined_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, avatar = excluded.avatar,
       last_seen_at = excluded.last_seen_at`
  );
  const insertItem = db.prepare(
    `INSERT INTO queue_items (id, pos, track, guest_id, singer, added_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertHistory = db.prepare(
    `INSERT OR REPLACE INTO history
       (queue_item_id, track, guest_id, singer, ended_at, status, rating, cheers)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const upsertMeta = db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );

  return {
    saveGuest(g) {
      upsertGuest.run(
        g.id,
        g.tokenHash,
        g.name,
        g.avatarEmoji,
        g.color,
        g.joinedAt,
        g.lastSeenAt
      );
    },
    saveQueue(queue) {
      transaction(db, () => {
        db.exec("DELETE FROM queue_items");
        queue.forEach((item, pos) =>
          insertItem.run(
            item.id,
            pos,
            JSON.stringify(item.track),
            item.guestId,
            JSON.stringify(item.singer),
            item.addedAt,
            item.status
          )
        );
      });
    },
    appendHistory(e: HistoryEntry) {
      insertHistory.run(
        e.queueItemId,
        JSON.stringify(e.track),
        e.guestId,
        JSON.stringify(e.singer),
        e.endedAt,
        e.status,
        e.rating ? JSON.stringify(e.rating) : null,
        e.cheers
      );
    },
    saveMeta(key: MetaKey, value: string) {
      upsertMeta.run(key, value);
    },
  };
}
