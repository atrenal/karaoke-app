// What the room writes. JSON columns hold contract shapes; load.ts re-validates
// them at boot so a damaged or stale database can't smuggle bad data in.
import type { HistoryEntry } from "@karaoke/shared";
import { transaction, type Db } from "./db.ts";
import type { MetaKey, RoomStore } from "../room/types.ts";
import { findHistory } from "./history.ts";

export { loadRoom, type LoadedRoom } from "./load.ts";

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

  const retire = db.prepare(
    "UPDATE guests SET left_at = ? WHERE left_at IS NULL AND (? IS NULL OR id = ?)"
  );

  return {
    atomic: fn => transaction(db, fn),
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
    findHistory(queueItemId: string) {
      return findHistory(db, queueItemId);
    },
    saveMeta(key: MetaKey, value: string) {
      upsertMeta.run(key, value);
    },
    retireGuests(at: number, guestId?: string) {
      retire.run(at, guestId ?? null, guestId ?? null);
    },
  };
}
