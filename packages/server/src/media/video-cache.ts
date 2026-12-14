// Opt-in fallback for YouTube videos whose owners block embedding: yt-dlp fetches
// the video to the server, and the TV plays the file in its own <video> element.
// Downloading goes against YouTube's terms, so the host has to switch it on. Files
// are kept in one folder, pruned to a size cap, and cleared when the party ends.
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** What the folder may hold: finished downloads only, never yt-dlp's .part files. */
const VIDEO_FILE = /^([A-Za-z0-9_-]{11})\.(mp4|webm)$/;
export const FETCH_TIMEOUT_MS = 5 * 60_000;

export type RunResult = { code: number; stderr: string };
export type Run = (
  bin: string,
  args: string[],
  timeoutMs: number
) => Promise<RunResult>;

/** What the room and the HTTP route need from the cache. */
export type VideoFetcher = {
  readonly available: boolean;
  /** Bytes on disk, kept up to date by fetch and clear. */
  readonly bytes: number;
  /** Downloads (or finds) the video; resolves to its file name. */
  fetch(videoId: string): Promise<string>;
  /** The full path of a cached file, or null. */
  path(file: string): string | null;
  /** Deletes every file but `keep` (the one playing now). */
  clear(keep?: string): void;
};

export type YtDlpOptions = {
  dir: string;
  bin: string;
  maxBytes: number;
  run?: Run;
  log?: (message: string) => void;
};

/** Runs a command, keeping the end of its stderr; a missing binary is code -1. */
export const runCommand: Run = (bin, args, timeoutMs) =>
  new Promise(resolve => {
    let stderr = "";
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on("error", error => {
      clearTimeout(timer);
      resolve({ code: -1, stderr: error.message });
    });
    child.on("close", code => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stderr });
    });
  });

export class YtDlpCache implements VideoFetcher {
  available = false;
  bytes = 0;
  private ffmpeg = false;
  private readonly options: YtDlpOptions;
  private readonly run: Run;
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(options: YtDlpOptions) {
    this.options = options;
    this.run = options.run ?? runCommand;
  }

  /** Finds yt-dlp and ffmpeg, and keeps a standalone yt-dlp up to date. */
  async probe(): Promise<void> {
    const { bin, log } = this.options;
    this.available = (await this.run(bin, ["--version"], 10_000)).code === 0;
    if (!this.available) return;
    this.ffmpeg = (await this.run("ffmpeg", ["-version"], 10_000)).code === 0;
    // YouTube changes often and old yt-dlp versions stop working. -U updates a
    // standalone binary (the Docker image's) and fails harmlessly for pip or apt.
    const update = await this.run(bin, ["-U"], 120_000);
    if (update.code !== 0) log?.("[videos] yt-dlp didn't update itself");
    this.bytes = this.measure();
  }

  fetch(videoId: string): Promise<string> {
    if (!VIDEO_ID.test(videoId))
      return Promise.reject(new Error("Not a video id"));
    const cached = this.files().find(f => f.id === videoId);
    if (cached) return Promise.resolve(cached.name);
    const running = this.inFlight.get(videoId);
    if (running) return running;
    const job = this.download(videoId).finally(() =>
      this.inFlight.delete(videoId)
    );
    this.inFlight.set(videoId, job);
    return job;
  }

  path(file: string): string | null {
    if (!VIDEO_FILE.test(file)) return null;
    return this.files().some(f => f.name === file)
      ? join(this.options.dir, file)
      : null;
  }

  clear(keep?: string): void {
    for (const f of this.files()) {
      if (f.name !== keep) rmSync(join(this.options.dir, f.name));
    }
    this.bytes = this.measure();
  }

  private async download(videoId: string): Promise<string> {
    const { dir, bin } = this.options;
    mkdirSync(dir, { recursive: true });
    // Without ffmpeg, only a single file with sound and picture will do.
    const format = this.ffmpeg
      ? ["-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"]
      : ["-f", "b[ext=mp4]/b"];
    const merge = this.ffmpeg ? ["--merge-output-format", "mp4"] : [];
    const result = await this.run(
      bin,
      [
        "--no-playlist",
        "--no-progress",
        ...format,
        ...merge,
        "--max-filesize",
        "1G",
        "-o",
        join(dir, `${videoId}.%(ext)s`),
        "--",
        `https://www.youtube.com/watch?v=${videoId}`,
      ],
      FETCH_TIMEOUT_MS
    );
    const file = this.files().find(f => f.id === videoId);
    if (result.code !== 0 || !file) {
      const why = result.stderr.trim().split("\n").at(-1) ?? "";
      throw new Error(`yt-dlp couldn't fetch the video ${why}`.trim());
    }
    this.prune(file.name);
    return file.name;
  }

  /** Oldest files go until the folder fits the cap; the newest one always stays. */
  private prune(keep: string): void {
    const files = this.files().sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const f of files) {
      if (total <= this.options.maxBytes) break;
      if (f.name === keep) continue;
      rmSync(join(this.options.dir, f.name));
      total -= f.size;
    }
    this.bytes = total;
  }

  private measure(): number {
    return this.files().reduce((sum, f) => sum + f.size, 0);
  }

  private files() {
    let names: string[];
    try {
      names = readdirSync(this.options.dir);
    } catch {
      return [];
    }
    return names.flatMap(name => {
      const match = VIDEO_FILE.exec(name);
      if (!match) return [];
      const stat = statSync(join(this.options.dir, name));
      return [{ name, id: match[1], size: stat.size, mtimeMs: stat.mtimeMs }];
    });
  }
}
