// The song catalog: a big text list of popular songs (see docs/SONG-CATALOG.md)
// that guests browse by language and decade, or search by title and artist. The
// file is indexed into SQLite (songlist-import.ts, in a worker) when the server
// starts and the file is new or changed; later starts reuse the index. It holds no
// media: a guest who picks a song looks for a karaoke video of it on YouTube.
// Anything wrong with the file leaves the catalog unavailable (or on its last
// good index), never the party down.
import { existsSync, statSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import type { SongListQuery } from "@karaoke/shared";
import {
  INDEX_VERSION,
  importSongList,
  type SourceStamp,
} from "./songlist-import.ts";
import { querySongs, type SongPage } from "./songlist-query.ts";

export { ftsQuery, toEntry, type SongPage } from "./songlist-query.ts";

export type SongListState = "ready" | "loading" | "missing";

type Options = {
  /** The catalog file (.tsv or .tsv.gz), or null for none. */
  source: string | null;
  /** Where the SQLite index goes. */
  indexPath: string;
  log?: (message: string) => void;
  /** Import on this thread (tests); the server uses a worker. */
  inline?: boolean;
  /** Longest an import may take before it is given up (default 15 minutes). */
  importTimeoutMs?: number;
  /** Called when the state changes (the room shows hosts the setting). */
  onChange?: () => void;
};

function stamp(path: string): SourceStamp {
  const { size, mtimeMs } = statSync(path);
  return { path, size, mtimeMs: Math.round(mtimeMs) };
}

/** Imports in a worker; a crash, an early exit or the timeout rejects. */
export function runWorker(
  source: SourceStamp,
  target: string,
  timeoutMs: number
): Promise<number> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./songlist-import.ts", import.meta.url),
      { workerData: { songListImport: true, source, target } }
    );
    const timer = setTimeout(() => {
      reject(new Error(`gave up after ${Math.round(timeoutMs / 1000)} s`));
      void worker.terminate();
    }, timeoutMs);
    const done = () => clearTimeout(timer);
    worker.once(
      "message",
      (m: { ok: boolean; count?: number; error?: string }) => {
        done();
        if (m.ok) resolve(m.count ?? 0);
        else reject(new Error(m.error));
      }
    );
    worker.once("error", error => {
      done();
      reject(error);
    });
    worker.once("exit", code => {
      done();
      reject(new Error(`the indexer stopped (exit code ${code})`));
    });
  });
}

type IndexInfo = { version?: string; source?: SourceStamp; size: number };

function readInfo(db: DatabaseSync): IndexInfo {
  const rows = db.prepare("SELECT key, value FROM info").all() as {
    key: string;
    value: string;
  }[];
  const info = new Map(rows.map(r => [r.key, r.value]));
  return {
    version: info.get("version"),
    source: JSON.parse(info.get("source") ?? "null") ?? undefined,
    size: Number(info.get("size") ?? 0),
  };
}

const sameFile = (a: SourceStamp | undefined, b: SourceStamp) =>
  a?.path === b.path && a.size === b.size && a.mtimeMs === b.mtimeMs;

export class SongList {
  private readonly options: Options;
  private db: DatabaseSync | null = null;
  state: SongListState;
  size = 0;

  constructor(options: Options) {
    this.options = options;
    const found = Boolean(options.source && existsSync(options.source));
    if (options.source && !found) {
      options.log?.(
        `[songs] No song catalog at ${options.source}: the catalog is off`
      );
    }
    this.state = found ? "loading" : "missing";
  }

  /** There is a catalog file (it may still be indexing). */
  get available(): boolean {
    return this.state !== "missing";
  }

  /** Opens the index, building it first when the file is new or changed. */
  async start(): Promise<void> {
    const { source, log } = this.options;
    if (this.state === "missing" || !source) return;
    try {
      const file = stamp(source);
      if (!this.open(info => sameFile(info.source, file))) {
        await this.rebuild(file);
      }
    } catch (error) {
      log?.(`[songs] Couldn't index ${source}: ${(error as Error).message}`);
      // A usable index from an earlier file beats none.
      if (this.open(() => true)) {
        log?.("[songs] Using the song catalog from the last good file");
      }
    }
    this.setState(this.db ? "ready" : "missing");
  }

  private async rebuild(file: SourceStamp) {
    const { indexPath, log, inline, importTimeoutMs } = this.options;
    log?.(`[songs] Indexing the song catalog ${file.path}…`);
    const started = Date.now();
    const count = inline
      ? await importSongList(file, indexPath)
      : await runWorker(file, indexPath, importTimeoutMs ?? 15 * 60_000);
    log?.(`[songs] ${count} songs indexed in ${Date.now() - started} ms`);
    if (!this.open(info => sameFile(info.source, file))) {
      throw new Error("the new index didn't open");
    }
  }

  private setState(state: SongListState) {
    this.state = state;
    this.options.onChange?.();
  }

  /** Opens the index if it exists, is this version and passes `accept`. */
  private open(accept: (info: IndexInfo) => boolean): boolean {
    if (!existsSync(this.options.indexPath)) return false;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(this.options.indexPath, { readOnly: true });
      const info = readInfo(db);
      if (info.version !== INDEX_VERSION || !accept(info)) {
        db.close();
        return false;
      }
      this.db?.close();
      this.db = db;
      this.size = info.size;
      return true;
    } catch {
      db?.close();
      return false;
    }
  }

  /** A page of songs, most popular first: browse (no q) or search. */
  query(query: SongListQuery): SongPage {
    if (!this.db) return { songs: [], more: false };
    return querySongs(this.db, query);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
