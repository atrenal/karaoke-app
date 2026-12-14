// YouTube search without an API key: yt-dlp reads YouTube's own search page.
// Opt-in, off by default, because scraping goes against YouTube's terms: the host
// switches it on (room/fallback.ts), and an API key, when set, always wins.
// yt-dlp runs without a shell, the query comes after "--", and a slow search is
// killed after 10 s.
import { execFile } from "node:child_process";
import { CATALOG_SEARCH, MAX_TRACK_SEC, type Track } from "@karaoke/shared";
import { SEARCH_MIN_SEC, YouTubeError, youtubeTrack } from "./youtube-api.ts";

export const KEYLESS_TIMEOUT_MS = 10_000;
/** yt-dlp searches running at once for the whole party, and waiting for a turn. */
export const KEYLESS_LIMITS = { running: 2, waiting: 6 };
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const NOT_A_SONG = new Set(["is_live", "is_upcoming", "post_live"]);

/** What the YouTube source needs from keyless search. */
export type KeylessSearch = {
  /** yt-dlp is there and the host switched keyless search on. */
  enabled(): boolean;
  /** Up to CATALOG_SEARCH.youtubeMax playable tracks; throws a YouTubeError. */
  search(query: string): Promise<Track[]>;
};

export type ExecResult = { error: Error | null; stdout: string };
export type Exec = (
  bin: string,
  args: string[],
  timeoutMs: number
) => Promise<ExecResult>;

/** Runs a command with no shell and collects its stdout. */
export const execCommand: Exec = (bin, args, timeoutMs) =>
  new Promise(resolve => {
    execFile(
      bin,
      args,
      {
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        // Only what yt-dlp needs: none of the server's secrets.
        env: {
          NODE_ENV: process.env.NODE_ENV,
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
        },
      },
      (error, stdout) => resolve({ error, stdout: String(stdout) })
    );
  });

/** The yt-dlp arguments for a search; the query can't be read as an option. */
export function searchArgs(query: string): string[] {
  const q = /karaoke/i.test(query) ? query : `${query} karaoke`;
  return [
    "--ignore-config",
    "--no-cache-dir",
    "--flat-playlist",
    "--dump-json",
    "--no-warnings",
    "--",
    `ytsearch${CATALOG_SEARCH.youtubeMax}:${q}`,
  ];
}

type Entry = {
  id?: unknown;
  title?: unknown;
  channel?: unknown;
  uploader?: unknown;
  duration?: unknown;
  live_status?: unknown;
  url?: unknown;
};

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A song: a normal video of a sensible length, not a Short or a stream. */
export function entryTrack(entry: Entry): Track | null {
  const id = text(entry.id);
  const duration = entry.duration;
  if (!VIDEO_ID.test(id) || typeof duration !== "number") return null;
  if (NOT_A_SONG.has(text(entry.live_status))) return null;
  if (text(entry.url).includes("/shorts/")) return null;
  const sec = Math.round(duration);
  if (sec < SEARCH_MIN_SEC || sec > MAX_TRACK_SEC) return null;
  const title = text(entry.title);
  if (!title) return null;
  const channel = text(entry.channel) || text(entry.uploader);
  return youtubeTrack(id, title, channel, sec);
}

/** One JSON object a line; lines that aren't one are skipped, none at all fails. */
export function parseSearchOutput(stdout: string): Track[] {
  const lines = stdout.split("\n").filter(line => line.trim());
  let parsed = 0;
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const line of lines) {
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    parsed++;
    const track = entry && typeof entry === "object" ? entryTrack(entry) : null;
    if (track && !seen.has(track.id)) {
      seen.add(track.id);
      tracks.push(track);
    }
  }
  if (lines.length > 0 && parsed === 0) {
    throw new YouTubeError("search", "yt-dlp printed something unexpected");
  }
  return tracks.slice(0, CATALOG_SEARCH.youtubeMax);
}

/** At most `running` at once; `waiting` more queue for a turn, the rest are refused. */
export function createGate(limits = KEYLESS_LIMITS) {
  let running = 0;
  const queue: (() => void)[] = [];
  const release = () => {
    const next = queue.shift();
    if (next) next();
    else running--;
  };
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running < limits.running) running++;
    else if (queue.length < limits.waiting) {
      await new Promise<void>(resolve => queue.push(resolve));
    } else {
      throw new YouTubeError(
        "unavailable",
        "Too many YouTube searches at once"
      );
    }
    try {
      return await work();
    } finally {
      release();
    }
  };
}

export type YtDlpSearchOptions = {
  bin: string;
  enabled(): boolean;
  exec?: Exec;
  timeoutMs?: number;
  limits?: typeof KEYLESS_LIMITS;
};

export function createYtDlpSearch(options: YtDlpSearchOptions): KeylessSearch {
  const exec = options.exec ?? execCommand;
  const timeoutMs = options.timeoutMs ?? KEYLESS_TIMEOUT_MS;
  const gate = createGate(options.limits);
  return {
    enabled: options.enabled,
    async search(query) {
      const { error, stdout } = await gate(() =>
        exec(options.bin, searchArgs(query), timeoutMs)
      );
      if (error) {
        const killed = (error as { killed?: boolean }).killed;
        throw new YouTubeError(
          "search",
          killed
            ? `yt-dlp search took longer than ${timeoutMs / 1000} s`
            : `yt-dlp search failed: ${error.message.split("\n")[0]}`
        );
      }
      return parseSearchOutput(stdout);
    },
  };
}
