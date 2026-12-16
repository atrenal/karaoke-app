// The song catalog: a big text list of popular songs (see docs/SONG-CATALOG.md)
// that guests browse by language and decade, or search by title and artist. The
// file is indexed once into SQLite (songlist-import.ts, in a worker); later
// starts reuse the index until the file changes. It holds no media: a guest who
// picks a song looks for a karaoke video of it on YouTube.
import { existsSync, statSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import {
  SongListEntrySchema,
  type SongListEntry,
  type SongListQuery,
  type SongListResult,
} from "@karaoke/shared";
import {
  INDEX_VERSION,
  importSongList,
  type SourceStamp,
} from "./songlist-import.ts";

export type SongListState = "ready" | "loading" | "missing";
export type SongPage = { songs: SongListEntry[]; more: boolean };

type Options = {
  /** The catalog file (.tsv or .tsv.gz), or null for none. */
  source: string | null;
  /** Where the SQLite index goes. */
  indexPath: string;
  log?: (message: string) => void;
  /** Import on this thread (tests); the server uses a worker. */
  inline?: boolean;
  /** Called when the state changes (the room shows hosts the setting). */
  onChange?: () => void;
};

type SongRow = {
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

/** Han, kana and Hangul: searched by substring, since words don't split there. */
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u1100-\u11ff]/;

export function toEntry(row: SongRow): SongListEntry {
  return SongListEntrySchema.parse({
    id: row.id,
    title: row.title.slice(0, 500),
    artist: row.artist.slice(0, 500),
    year: row.year,
    durationSec: row.duration,
    language: row.language.slice(0, 8),
    popularity: row.popularity,
    genres: row.genres
      .split(";")
      .filter(Boolean)
      .slice(0, 10)
      .map(g => g.slice(0, 100)),
    album: row.album.slice(0, 500),
    explicit: row.explicit === 1,
  });
}

/** Each word as a quoted prefix term, all required: `"queen"* "bohem"*`. */
export function ftsQuery(text: string): string {
  return text
    .split(/[\s\p{P}]+/u)
    .filter(Boolean)
    .map(word => `"${word.replace(/"/g, "")}"*`)
    .join(" ");
}

function stamp(path: string): SourceStamp {
  const { size, mtimeMs } = statSync(path);
  return { path, size, mtimeMs: Math.round(mtimeMs) };
}

function runWorker(source: SourceStamp, target: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./songlist-import.ts", import.meta.url),
      {
        workerData: { songListImport: true, source, target },
      }
    );
    worker.once(
      "message",
      (m: { ok: boolean; count?: number; error?: string }) =>
        m.ok ? resolve(m.count ?? 0) : reject(new Error(m.error))
    );
    worker.once("error", reject);
  });
}

export class SongList {
  private readonly options: Options;
  private db: DatabaseSync | null = null;
  state: SongListState;
  size = 0;

  constructor(options: Options) {
    this.options = options;
    this.state =
      options.source && existsSync(options.source) ? "loading" : "missing";
  }

  /** There is a catalog file (it may still be indexing). */
  get available(): boolean {
    return this.state !== "missing";
  }

  /** Opens the index, building it first when the file is new or changed. */
  async start(): Promise<void> {
    const { source, indexPath, log, inline } = this.options;
    if (this.state === "missing" || !source) return;
    const file = stamp(source);
    if (!this.openIfCurrent(file)) {
      log?.(`[songs] Indexing the song catalog ${source}…`);
      const started = Date.now();
      try {
        const count = inline
          ? await importSongList(file, indexPath)
          : await runWorker(file, indexPath);
        log?.(`[songs] ${count} songs indexed in ${Date.now() - started} ms`);
      } catch (error) {
        log?.(`[songs] Couldn't index ${source}: ${(error as Error).message}`);
        this.setState("missing");
        return;
      }
      this.openIfCurrent(file);
    }
    this.setState(this.db ? "ready" : "missing");
  }

  private setState(state: SongListState) {
    this.state = state;
    this.options.onChange?.();
  }

  private openIfCurrent(file: SourceStamp): boolean {
    if (!existsSync(this.options.indexPath)) return false;
    const db = new DatabaseSync(this.options.indexPath, { readOnly: true });
    try {
      const info = new Map(
        (
          db.prepare("SELECT key, value FROM info").all() as {
            key: string;
            value: string;
          }[]
        ).map(r => [r.key, r.value])
      );
      const source = JSON.parse(info.get("source") ?? "null") as SourceStamp;
      const current =
        info.get("version") === INDEX_VERSION &&
        source?.path === file.path &&
        source.size === file.size &&
        source.mtimeMs === file.mtimeMs;
      if (!current) {
        db.close();
        return false;
      }
      this.db = db;
      this.size = Number(info.get("size") ?? 0);
      return true;
    } catch {
      db.close();
      return false;
    }
  }

  /** A page of songs, most popular first: browse (no q) or search. */
  query(query: SongListQuery): SongPage {
    if (!this.db) return { songs: [], more: false };
    const where: string[] = [];
    const params: (string | number)[] = [];
    let from = "songs s";
    const text = query.q.trim();
    if (text && CJK.test(text)) {
      where.push("instr(s.title || ' ' || s.artist, ?) > 0");
      params.push(text);
    } else if (text) {
      const match = ftsQuery(text);
      if (!match) return { songs: [], more: false };
      from = "songs_fts f JOIN songs s ON s.rank = f.rowid";
      where.push("songs_fts MATCH ?");
      params.push(match);
    }
    if (query.lang) {
      where.push("s.language = ?");
      params.push(query.lang);
    }
    if (query.decade !== undefined) {
      where.push("s.decade = ?");
      params.push(query.decade);
    }
    const sql = `SELECT s.* FROM ${from}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY s.rank LIMIT ? OFFSET ?`;
    const rows = this.db
      .prepare(sql)
      .all(...params, query.limit + 1, query.offset) as SongRow[];
    return {
      songs: rows.slice(0, query.limit).map(toEntry),
      more: rows.length > query.limit,
    };
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}

/** GET /api/songs: a page, or why there is none (no file, indexing, host's off). */
export function songListResult(
  list: SongList,
  enabled: boolean,
  query: SongListQuery
): SongListResult {
  const status = !list.available
    ? "missing"
    : !enabled
      ? "off"
      : list.state === "ready"
        ? "ready"
        : "loading";
  if (status !== "ready") return { status, size: 0, songs: [], more: false };
  return { status, size: list.size, ...list.query(query) };
}
