// Indexes the song catalog file (tab-separated text, optionally gzipped) into a
// SQLite database with full-text search, so millions of songs search in
// milliseconds without living in memory. Runs in a worker thread (songlist.ts):
// a big file takes a minute or two, and the party keeps running meanwhile.
import { createReadStream, rmSync, renameSync } from "node:fs";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createGunzip } from "node:zlib";
import { parentPort, workerData } from "node:worker_threads";

/** Bumped when the index layout changes, so old indexes are rebuilt. */
export const INDEX_VERSION = "1";

export type SourceStamp = { path: string; size: number; mtimeMs: number };

const SCHEMA = `
  CREATE TABLE songs (
    rank INTEGER PRIMARY KEY,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    year INTEGER,
    decade INTEGER,
    duration INTEGER,
    language TEXT NOT NULL,
    popularity INTEGER NOT NULL,
    genres TEXT NOT NULL,
    album TEXT NOT NULL,
    explicit INTEGER NOT NULL
  );
  CREATE TABLE info (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE VIRTUAL TABLE songs_fts USING fts5(
    title, artist, content='songs', content_rowid='rank',
    tokenize='unicode61 remove_diacritics 2'
  );`;

const INDEXES = `
  CREATE INDEX songs_language ON songs (language, decade, rank);
  CREATE INDEX songs_decade ON songs (decade, rank);
  INSERT INTO songs_fts (songs_fts) VALUES ('rebuild');`;

type Row = Record<string, string>;

const int = (text: string | undefined): number | null => {
  const n = Number.parseInt(text ?? "", 10);
  return Number.isFinite(n) ? n : null;
};

/** One line of the file as insert values, or null when it has no title or artist. */
export function songValues(row: Row, rank: number) {
  const title = row.title?.trim();
  const artist = row.artist?.trim();
  if (!title || !artist) return null;
  const year = int(row.year);
  const popularity = Math.min(100, Math.max(0, int(row.popularity) ?? 0));
  return [
    rank,
    row.id?.trim() || `row${rank}`,
    title,
    artist,
    year,
    year === null ? null : Math.floor(year / 10) * 10,
    int(row.duration),
    (row.language ?? "").trim().toLowerCase() || "other",
    popularity,
    row.genres ?? "",
    row.album ?? "",
    row.explicit === "1" || row.explicit === "true" ? 1 : 0,
  ] as const;
}

function lines(path: string) {
  const file = createReadStream(path);
  const input = path.endsWith(".gz") ? file.pipe(createGunzip()) : file;
  return createInterface({ input, crlfDelay: Infinity });
}

/** Builds the index at `target` from the catalog file; returns the song count. */
export async function importSongList(
  source: SourceStamp,
  target: string
): Promise<number> {
  const temp = `${target}.building`;
  rmSync(temp, { force: true });
  const db = new DatabaseSync(temp);
  try {
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
    db.exec(SCHEMA);
    const insert = db.prepare(
      "INSERT INTO songs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    let header: string[] | null = null;
    let rank = 0;
    db.exec("BEGIN");
    for await (const line of lines(source.path)) {
      const cells = line.split("\t");
      if (!header) {
        header = cells.map(c => c.trim().toLowerCase());
        continue;
      }
      const row = Object.fromEntries(header.map((h, i) => [h, cells[i]]));
      const values = songValues(row, rank + 1);
      if (!values) continue;
      insert.run(...values);
      rank++;
      if (rank % 50_000 === 0) db.exec("COMMIT; BEGIN");
    }
    db.exec("COMMIT");
    db.exec(INDEXES);
    const info = db.prepare("INSERT INTO info VALUES (?, ?)");
    info.run("version", INDEX_VERSION);
    info.run("source", JSON.stringify(source));
    info.run("size", String(rank));
    db.close();
    renameSync(temp, target);
    return rank;
  } catch (error) {
    if (db.isOpen) db.close();
    rmSync(temp, { force: true });
    throw error;
  }
}

// As a worker: import, then report the count or the error.
if (parentPort && workerData?.songListImport) {
  const { source, target } = workerData as {
    source: SourceStamp;
    target: string;
  };
  importSongList(source, target).then(
    count => parentPort!.postMessage({ ok: true, count }),
    (error: Error) =>
      parentPort!.postMessage({ ok: false, error: error.message })
  );
}
