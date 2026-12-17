// yt-dlp fetches YouTube videos to the server, and the TV plays the file in its
// own <video> element: for videos whose owners block embedding (the fallback), or
// for every YouTube song (yt-dlp first). Both are opt-in.
// Downloading goes against YouTube's terms, so the host has to switch it on. One
// download runs at a time, in its own folder under .partial/, and only a finished
// file is moved into the cache: a failed or cancelled one leaves nothing behind.
// The folder is pruned to a size cap and cleared when the party ends.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
} from "node:fs";
import { join } from "node:path";
import { folderBytes, listDir, statOrNull } from "./files.ts";
import { progressTracker, runCommand, type Run } from "./run.ts";

export { runCommand, type Run, type RunResult } from "./run.ts";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** What the cache may serve: finished downloads only. */
const VIDEO_FILE = /^([A-Za-z0-9_-]{11})\.(mp4|webm)$/;
const PARTIAL = ".partial";
export const FETCH_TIMEOUT_MS = 5 * 60_000;
/** yt-dlp's own limit on one copy (bytes), lowered to fit a smaller cap. */
const MAX_FILE_BYTES = 1024 ** 3;
/**
 * YouTube's player challenges need a JavaScript runtime, and yt-dlp only looks for
 * Deno by default: without one it finds no playable format. This server's own Node
 * does the job. yt-dlp 2025.11 or later knows the option.
 */
export const JS_RUNTIME = ["--js-runtimes", `node:${process.execPath}`];

/** A prefetch downloads at most this fast, so the song playing keeps its bandwidth. */
export const BACKGROUND_RATE = "4M";

export type FetchOptions = {
  /** Video ids the size cap must not delete for room (the song on stage, the next). */
  keep?: readonly string[];
  /** A prefetch: rate-limited (BACKGROUND_RATE). */
  background?: boolean;
};

/** What the room and the HTTP route need from the cache. */
export type VideoFetcher = {
  readonly available: boolean;
  /** Bytes on disk, downloads in progress included. */
  readonly bytes: number;
  /** Downloads (or finds) the video; resolves to its file name. Cancels any other. */
  fetch(videoId: string, options?: FetchOptions): Promise<string>;
  /** Stops the download in progress (only if it's of `videoId`, when given); its fetch rejects. */
  cancel(videoId?: string): void;
  /** The full path of a cached file, or null. */
  path(file: string): string | null;
  /** Cancels any download and deletes every file but `keep` (the one playing now). */
  clear(keep?: string): void;
  /**
   * Keeps the `maxFiles` most recently used copies, plus those of `keepIds` (the
   * song on stage and the next one) and the download in progress.
   */
  trim?(maxFiles: number, keepIds: readonly string[]): void;
  /** How far the download of this video has got (0 to 1), or null. */
  progressOf?(videoId: string): number | null;
  /** Called as a download moves on, at most once per percent. */
  onProgress?(listener: (videoId: string, fraction: number) => void): void;
};

export type YtDlpOptions = {
  dir: string;
  bin: string;
  maxBytes: number;
  run?: Run;
  log?: (message: string) => void;
};

type Active = {
  videoId: string;
  abort: AbortController;
  job: Promise<string>;
  progress: number;
  options: FetchOptions;
};
type CachedFile = { name: string; id: string; size: number; mtimeMs: number };

export class YtDlpCache implements VideoFetcher {
  available = false;
  bytes = 0;
  private ffmpeg = false;
  private readonly options: YtDlpOptions;
  private readonly run: Run;
  private active: Active | null = null;
  private readonly progressListeners = new Set<
    (videoId: string, fraction: number) => void
  >();

  constructor(options: YtDlpOptions) {
    this.options = options;
    this.run = options.run ?? runCommand;
  }

  /**
   * Finds yt-dlp (one new enough to take JS_RUNTIME) and ffmpeg, and drops
   * downloads a restart cut short.
   */
  async probe(): Promise<void> {
    const { bin, log } = this.options;
    if ((await this.run(bin, ["--version"], 10_000)).code !== 0) return;
    const args = ["--ignore-config", ...JS_RUNTIME, "--version"];
    this.available = (await this.run(bin, args, 10_000)).code === 0;
    if (!this.available) {
      log?.("[videos] yt-dlp is too old: the fallback needs 2025.11 or later");
      return;
    }
    this.ffmpeg = (await this.run("ffmpeg", ["-version"], 10_000)).code === 0;
    this.removePartials();
    this.bytes = this.measure();
  }

  fetch(videoId: string, options: FetchOptions = {}): Promise<string> {
    if (!VIDEO_ID.test(videoId))
      return Promise.reject(new Error("Not a video id"));
    const cached = this.files().find(f => f.id === videoId);
    if (cached) {
      this.touch(cached.name);
      this.bytes = this.measure();
      return Promise.resolve(cached.name);
    }
    if (this.active?.videoId === videoId) return this.active.job;
    this.cancel();
    const abort = new AbortController();
    // Active before the download starts, so its first progress line counts.
    const active: Active = {
      videoId,
      abort,
      job: Promise.resolve(""),
      progress: 0,
      options,
    };
    this.active = active;
    active.job = this.download(active).finally(() => {
      if (this.active === active) this.active = null;
    });
    return active.job;
  }

  progressOf(videoId: string): number | null {
    return this.active?.videoId === videoId ? this.active.progress : null;
  }

  onProgress(listener: (videoId: string, fraction: number) => void): void {
    this.progressListeners.add(listener);
  }

  trim(maxFiles: number, keepIds: readonly string[]): void {
    const others = this.files()
      .filter(f => !keepIds.includes(f.id))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const f of others.slice(Math.max(0, maxFiles))) this.remove(f.name);
    this.bytes = this.measure();
  }

  cancel(videoId?: string): void {
    if (videoId !== undefined && this.active?.videoId !== videoId) return;
    this.active?.abort.abort();
    this.active = null;
  }

  path(file: string): string | null {
    if (!VIDEO_FILE.test(file)) return null;
    return this.files().some(f => f.name === file)
      ? join(this.options.dir, file)
      : null;
  }

  clear(keep?: string): void {
    this.cancel();
    for (const f of this.files()) {
      if (f.name !== keep) this.remove(f.name);
    }
    this.removePartials();
    this.bytes = this.measure();
  }

  private fileLimit(): number {
    return Math.max(1, Math.min(MAX_FILE_BYTES, this.options.maxBytes));
  }

  private async download(active: Active) {
    const { videoId, abort, options } = active;
    const { signal } = abort;
    const { dir, bin, maxBytes } = this.options;
    const keep = [videoId, ...(options.keep ?? [])];
    mkdirSync(join(dir, PARTIAL), { recursive: true });
    // Room for the new copy first, so the folder stays under the cap.
    this.prune(maxBytes - this.fileLimit(), keep);
    const work = mkdtempSync(join(dir, PARTIAL, `${videoId}-`));
    try {
      const result = await this.run(
        bin,
        this.args(videoId, work, options.background === true),
        FETCH_TIMEOUT_MS,
        signal,
        progressTracker(this.ffmpeg, f => this.progressed(videoId, f))
      );
      if (signal.aborted) throw new Error("Download cancelled");
      const name = readdirSync(work).find(n => VIDEO_FILE.test(n));
      if (result.code !== 0 || !name) {
        const why = result.stderr.trim().split("\n").at(-1) ?? "";
        throw new Error(`yt-dlp couldn't fetch the video ${why}`.trim());
      }
      renameSync(join(work, name), join(dir, name));
      this.prune(maxBytes, keep);
      return name;
    } finally {
      rmSync(work, { recursive: true, force: true });
      this.bytes = this.measure();
    }
  }

  private progressed(videoId: string, fraction: number): void {
    if (this.active?.videoId !== videoId) return;
    this.active.progress = fraction;
    for (const listener of this.progressListeners) listener(videoId, fraction);
  }

  /** A copy played again counts as recently used for trim. */
  private touch(name: string): void {
    const now = new Date();
    try {
      utimesSync(join(this.options.dir, name), now, now);
    } catch {
      // Pruned meanwhile: the next fetch downloads it again.
    }
  }

  private args(videoId: string, work: string, background: boolean) {
    // Without ffmpeg, only a single file with sound and picture will do.
    const format = this.ffmpeg
      ? ["-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"]
      : ["-f", "b[ext=mp4]/b"];
    const merge = this.ffmpeg ? ["--merge-output-format", "mp4"] : [];
    const rate = background ? ["--limit-rate", BACKGROUND_RATE] : [];
    return [
      "--ignore-config",
      "--no-cache-dir",
      "--no-playlist",
      "--newline",
      ...JS_RUNTIME,
      ...format,
      ...merge,
      ...rate,
      "--max-filesize",
      String(this.fileLimit()),
      "-o",
      join(work, `${videoId}.%(ext)s`),
      "--",
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
  }

  /** Oldest files go until the folder takes at most `limit` bytes; `keep` ids stay. */
  private prune(limit: number, keep: readonly string[]): void {
    const files = this.files().sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const f of files) {
      if (total <= limit) break;
      if (keep.includes(f.id)) continue;
      this.remove(f.name);
      total -= f.size;
    }
  }

  private remove(name: string): void {
    rmSync(join(this.options.dir, name), { force: true });
  }

  /** Download folders, except the one in progress. */
  private removePartials(): void {
    rmSync(join(this.options.dir, PARTIAL), { recursive: true, force: true });
  }

  private measure(): number {
    const cached = this.files().reduce((sum, f) => sum + f.size, 0);
    return cached + folderBytes(join(this.options.dir, PARTIAL), 2);
  }

  private files(): CachedFile[] {
    return listDir(this.options.dir).flatMap(name => {
      const match = VIDEO_FILE.exec(name);
      const stat = match ? statOrNull(join(this.options.dir, name)) : null;
      if (!match || !stat) return [];
      return [{ name, id: match[1], size: stat.size, mtimeMs: stat.mtimeMs }];
    });
  }
}
