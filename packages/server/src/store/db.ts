// node:sqlite connection: WAL, foreign keys, hand-rolled migrations keyed on
// PRAGMA user_version, and a transaction helper. Synchronous by design: at party
// scale every write is a few rows.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Append only. Each entry moves the schema from user_version i to i + 1. */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE guests (
     id TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     avatar TEXT NOT NULL,
     color TEXT NOT NULL,
     joined_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL
   );
   CREATE TABLE queue_items (
     id TEXT PRIMARY KEY,
     pos INTEGER NOT NULL,
     track TEXT NOT NULL,
     guest_id TEXT NOT NULL REFERENCES guests(id),
     singer TEXT NOT NULL,
     added_at INTEGER NOT NULL,
     status TEXT NOT NULL
   );
   CREATE TABLE history (
     queue_item_id TEXT PRIMARY KEY,
     track TEXT NOT NULL,
     guest_id TEXT NOT NULL REFERENCES guests(id),
     singer TEXT NOT NULL,
     ended_at INTEGER NOT NULL,
     status TEXT NOT NULL,
     rating TEXT,
     cheers INTEGER NOT NULL
   );
   CREATE INDEX history_guest ON history(guest_id);
   CREATE TABLE host_tokens (
     token_hash TEXT PRIMARY KEY,
     expires_at INTEGER NOT NULL
   );`,
  // v2: idempotency replies and the last snapshot version survive restarts.
  `CREATE TABLE actions (
     identity TEXT NOT NULL,
     event TEXT NOT NULL,
     action_id TEXT NOT NULL,
     payload TEXT NOT NULL,
     reply TEXT NOT NULL,
     at INTEGER NOT NULL,
     PRIMARY KEY (identity, event, action_id)
   );
   CREATE INDEX actions_at ON actions(at);`,
  // v3: wrong-PIN counts per client address, so a restart doesn't lift a lockout.
  `CREATE TABLE pin_failures (
     client TEXT PRIMARY KEY,
     failures INTEGER NOT NULL,
     last_failure_at INTEGER NOT NULL,
     locked_until INTEGER NOT NULL
   );`,
  // v4: guests of an ended party are kept for history but no longer load.
  `ALTER TABLE guests ADD COLUMN left_at INTEGER;`,
  // v5: YouTube search cache, so repeated searches don't spend quota.
  `CREATE TABLE youtube_tracks (
     id TEXT PRIMARY KEY,
     track TEXT NOT NULL,
     fetched_at INTEGER NOT NULL
   );
   CREATE TABLE youtube_searches (
     query TEXT PRIMARY KEY,
     video_ids TEXT NOT NULL,
     fetched_at INTEGER NOT NULL
   );`,
  // v6: the songbook, YouTube songs that were queued here, found by name later.
  `CREATE TABLE songbook (
     id TEXT PRIMARY KEY,
     track TEXT NOT NULL,
     search_text TEXT NOT NULL,
     times INTEGER NOT NULL,
     last_added_at INTEGER NOT NULL
   );`,
  // v7: the Party DJ (room/auto-dj.ts) sings songs nobody queued. Its row exists
  // for the queue's and history's foreign keys; it has left, so it never loads as
  // a guest, and its token hash matches no token.
  `INSERT OR IGNORE INTO guests
     (id, token_hash, name, avatar, color, joined_at, last_seen_at, left_at)
   VALUES ('g_party-dj', 'party-dj', 'Party DJ', '🌟', '#0d9488', 0, 0, 0);`,
];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;" +
      " PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;"
  );
  migrate(db);
  return db;
}

export function schemaVersion(db: Db): number {
  const row = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  return row.user_version;
}

export function migrate(db: Db, migrations = MIGRATIONS): void {
  for (let v = schemaVersion(db); v < migrations.length; v++) {
    transaction(db, () => {
      db.exec(migrations[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

/**
 * Runs fn inside BEGIN/COMMIT, rolling back if it throws. Inside an open
 * transaction it just runs fn, so a command and everything it writes (history,
 * queue, versions, its idempotency record) commit or roll back together.
 */
export function transaction<T>(db: Db, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
