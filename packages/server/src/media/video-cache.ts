// yt-dlp fetches YouTube videos to the server, and the TV plays the file in its
// own <video> element: for videos whose owners block embedding (the fallback), or
// for every YouTube song (yt-dlp first). Both are opt-in.
// Downloading goes against YouTube's terms, so the host has to switch it on. One
// download runs at a time, in its own folder under .partial/, and only a finished
// file is moved into the cache: a failed or cancelled one leaves nothing behind.
// The folder is pruned to a size cap and cleared when the party ends.
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { childEnv } from "./child-env.ts";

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

export type RunResult = { code: number; stderr: string };
export type Run = (
  bin: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal
) => Promise<RunResult>;

/** What the room and the HTTP route need from the cache. */
export type VideoFetcher = {
  readonly available: boolean;
  /** Bytes on disk, downloads in progress included. */
  readonly bytes: number;
  /** Downloads (or finds) the video; resolves to its file name. Cancels any other. */
  fetch(videoId: string): Promise<string>;
  /** Stops the download in progress, if any; its fetch rejects. */
  cancel(): void;
  /** The full path of a cached file, or null. */
  path(file: string): string | null;
  /** Cancels any download and deletes every file but `keep` (the one playing now). */
  clear(keep?: string): void;
};

export type YtDlpOptions = {
  dir: string;
  bin: string;
  maxBytes: number;
  run?: Run;
  log?: (message: string) => void;
};

/** Kills the child and anything it started (yt-dlp runs ffmpeg to merge). */
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Runs a command, keeping the end of its stderr; a missing binary is code -1. */
export const runCommand: Run = (bin, args, timeoutMs, signal) =>
  new Promise(resolve => {
    let stderr = "";
    const child = spawn(bin, args, {
      stdio: ["ignore", "ignore", "pipe"],
      detached: true,
      // yt-dlp runs YouTube's scripts in Node: keep the server's secrets out.
      env: childEnv(),
    });
    const kill = () => killTree(child.pid);
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    const done = (result: RunResult) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", kill);
      resolve(result);
    };
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on("error", error => done({ code: -1, stderr: error.message }));
    child.on("close", code => done({ code: code ?? -1, stderr }));
  });

type Active = { videoId: string; abort: AbortController; job: Promise<string> };
type CachedFile = { name: string; id: string; size: number; mtimeMs: number };

export class YtDlpCache implements VideoFetcher {
  available = false;
  bytes = 0;
  private ffmpeg = false;
  private readonly options: YtDlpOptions;
  private readonly run: Run;
  private active: Active | null = null;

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

  fetch(videoId: string): Promise<string> {
    if (!VIDEO_ID.test(videoId))
      return Promise.reject(new Error("Not a video id"));
    const cached = this.files().find(f => f.id === videoId);
    if (cached) {
      this.bytes = this.measure();
      return Promise.resolve(cached.name);
    }
    if (this.active?.videoId === videoId) return this.active.job;
    this.cancel();
    const abort = new AbortController();
    const job = this.download(videoId, abort.signal).finally(() => {
      if (this.active?.abort === abort) this.active = null;
    });
    this.active = { videoId, abort, job };
    return job;
  }

  cancel(): void {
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

  private async download(videoId: string, signal: AbortSignal) {
    const { dir, bin, maxBytes } = this.options;
    mkdirSync(join(dir, PARTIAL), { recursive: true });
    // Room for the new copy first, so the folder stays under the cap.
    this.prune(maxBytes - this.fileLimit());
    const work = mkdtempSync(join(dir, PARTIAL, `${videoId}-`));
    try {
      const result = await this.run(
        bin,
        this.args(videoId, work),
        FETCH_TIMEOUT_MS,
        signal
      );
      if (signal.aborted) throw new Error("Download cancelled");
      const name = readdirSync(work).find(n => VIDEO_FILE.test(n));
      if (result.code !== 0 || !name) {
        const why = result.stderr.trim().split("\n").at(-1) ?? "";
        throw new Error(`yt-dlp couldn't fetch the video ${why}`.trim());
      }
      renameSync(join(work, name), join(dir, name));
      this.prune(maxBytes, name);
      return name;
    } finally {
      rmSync(work, { recursive: true, force: true });
      this.bytes = this.measure();
    }
  }

  private args(videoId: string, work: string): string[] {
    // Without ffmpeg, only a single file with sound and picture will do.
    const format = this.ffmpeg
      ? ["-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"]
      : ["-f", "b[ext=mp4]/b"];
    const merge = this.ffmpeg ? ["--merge-output-format", "mp4"] : [];
    return [
      "--ignore-config",
      "--no-cache-dir",
      "--no-playlist",
      "--no-progress",
      ...JS_RUNTIME,
      ...format,
      ...merge,
      "--max-filesize",
      String(this.fileLimit()),
      "-o",
      join(work, `${videoId}.%(ext)s`),
      "--",
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
  }

  /** Oldest files go until the folder takes at most `limit` bytes; `keep` stays. */
  private prune(limit: number, keep?: string): void {
    const files = this.files().sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const f of files) {
      if (total <= limit) break;
      if (f.name === keep) continue;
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

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** A file can vanish between listing and stat (a clear, a prune). */
function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function folderBytes(dir: string, depth: number): number {
  let total = 0;
  for (const name of listDir(dir)) {
    const stat = statOrNull(join(dir, name));
    if (stat?.isDirectory() && depth > 1)
      total += folderBytes(join(dir, name), depth - 1);
    else if (stat?.isFile()) total += stat.size;
  }
  return total;
}
