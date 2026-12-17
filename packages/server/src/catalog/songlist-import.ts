// Indexes the song catalog file (tab-separated text, optionally gzipped) into a
// SQLite database with full-text search, so millions of songs search in
// milliseconds without living in memory. Runs in a worker thread (songlist.ts):
// a big file takes a minute or two, and the party keeps running meanwhile.
import { createReadStream, rmSync, renameSync } from "node:fs";
import type { Readable } from "node:stream";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createGunzip } from "node:zlib";
import { parentPort, workerData } from "node:worker_threads";

/** Bumped when the index layout changes, so old indexes are rebuilt. */
export const INDEX_VERSION = "2";

export type SourceStamp = { path: string; size: number; mtimeMs: number };

/** Han, kana and Hangul: no spaces between words, so searched by substring. */
export const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u1100-\u11ff]/;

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
  );
  -- Only the songs written in CJK scripts (a few percent): substring search
  -- through trigrams, so a query never scans the whole catalog.
  CREATE VIRTUAL TABLE songs_cjk USING fts5(title, artist, tokenize='trigram');`;

const INDEXES = `
  CREATE INDEX songs_language ON songs (language, decade, rank);
  CREATE INDEX songs_decade ON songs (decade, rank);
  INSERT INTO songs_fts (songs_fts) VALUES ('rebuild');`;

type Row = Record<string, string>;

const int = (text: string | undefined): number | null => {
  const n = Number.parseInt(text ?? "", 10);
  return Number.isFinite(n) ? n : null;
};

/** The number when it is in range, else null. */
const within = (n: number | null, min: number, max: number) =>
  n !== null && n >= min && n <= max ? n : null;

/** One line of the file as insert values, or null when it has no title or artist. */
export function songValues(row: Row, rank: number) {
  const title = row.title?.trim().slice(0, 500);
  const artist = row.artist?.trim().slice(0, 500);
  if (!title || !artist) return null;
  const year = within(int(row.year), 1000, 2999);
  const popularity = Math.min(100, Math.max(0, int(row.popularity) ?? 0));
  return [
    rank,
    (row.id?.trim() || `row${rank}`).slice(0, 64),
    title,
    artist,
    year,
    year === null ? null : Math.floor(year / 10) * 10,
    within(int(row.duration), 0, 24 * 3600),
    ((row.language ?? "").trim().toLowerCase() || "other").slice(0, 8),
    popularity,
    (row.genres ?? "").slice(0, 1000),
    (row.album ?? "").slice(0, 500),
    row.explicit === "1" || row.explicit === "true" ? 1 : 0,
  ] as const;
}

/** The file's lines; a read or gunzip error rejects the loop instead of hanging. */
async function* lines(path: string): AsyncGenerator<string> {
  const file = createReadStream(path);
  const input: Readable = path.endsWith(".gz")
    ? file.pipe(createGunzip())
    : file;
  let failure: Error | null = null;
  const reader = createInterface({ input, crlfDelay: Infinity });
  const fail = (error: Error) => {
    failure ??= error;
    reader.close();
  };
  file.on("error", fail);
  input.on("error", fail);
  for await (const line of reader) {
    if (failure) break;
    yield line;
  }
  file.destroy();
  input.destroy();
  if (failure) throw failure;
}

function checkHeader(header: string[]) {
  if (!header.includes("title") || !header.includes("artist")) {
    throw new Error(
      "its first line must name the columns, including title and artist"
    );
  }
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
    const insertCjk = db.prepare(
      "INSERT INTO songs_cjk (rowid, title, artist) VALUES (?, ?, ?)"
    );
    let header: string[] | null = null;
    let rank = 0;
    db.exec("BEGIN");
    for await (const line of lines(source.path)) {
      const cells = line.split("\t");
      if (!header) {
        header = cells.map(c => c.trim().toLowerCase());
        checkHeader(header);
        continue;
      }
      const row = Object.fromEntries(header.map((h, i) => [h, cells[i]]));
      const values = songValues(row, rank + 1);
      if (!values) continue;
      insert.run(...values);
      if (CJK.test(values[2]) || CJK.test(values[3])) {
        insertCjk.run(values[0], values[2], values[3]);
      }
      rank++;
      if (rank % 50_000 === 0) db.exec("COMMIT; BEGIN");
    }
    db.exec("COMMIT");
    if (rank === 0) throw new Error("it has no songs");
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
