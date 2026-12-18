// Server settings, read once from env. Everything has a safe default so the server
// boots with no configuration at all.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PARTY_RULES,
  PHASE_DURATIONS_MS,
  RoomCodeSchema,
} from "@karaoke/shared";

export type ServerConfig = {
  port: number;
  dbPath: string;
  perSingerLimit: number;
  bumperMs: number;
  scoreMs: number;
  /** Multiplies bumper, score and grace timers (0.1 = ten times shorter). Env only; for tests. */
  timeScale: number;
  /** scrypt hash from ADMIN_PIN_HASH (see packages/server/scripts/hash-pin.ts), or null. */
  adminPinHash: string | null;
  /** ROOM_CODE pins the room code (4 letters, no I or O); otherwise it's random once and kept. */
  roomCode: string | null;
  /** YOUTUBE_API_KEY (YouTube Data API v3) turns on YouTube search; links work without it. */
  youtubeApiKey: string | null;
  /** PUBLIC_URL: the address phones open (http://192.168.1.50:3967), for the TV's QR code. */
  publicUrl: string | null;
  /** YTDLP_PATH: the yt-dlp binary for the video fallback ("yt-dlp" on PATH; empty turns it off). */
  ytdlpPath: string | null;
  /** KARAOKE_VIDEO_DIR: where fetched videos go (default: a videos folder by the database). */
  videoDir: string;
  /** VIDEO_CACHE_MB: the most space fetched videos may take. */
  videoCacheBytes: number;
  /** SONG_CATALOG: the song catalog file (.tsv or .tsv.gz), or null for none. */
  songCatalog: string | null;
  /** Its search index (default: song-catalog.db by the database). */
  songCatalogIndex: string;
};

type Env = Record<string, string | undefined>;

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function nonNegativeInt(value: string | undefined, fallback: number): number {
  if (!value?.trim()) return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function port(value: string | undefined, fallback: number): number {
  const n = positiveInt(value, fallback);
  return n <= 65_535 ? n : fallback;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function roomCode(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  const parsed = RoomCodeSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  console.warn(
    "[party] ROOM_CODE must be 4 letters (no I or O); using a random code"
  );
  return null;
}

/** The starter catalog that ships with the app, wherever it runs from. */
const STARTER_CATALOG = fileURLToPath(
  new URL("../../../catalog/songs.tsv.gz", import.meta.url)
);

/**
 * SONG_CATALOG when set ("" turns it off), else the first file that exists: the
 * full catalog by the database (songs.tsv or songs.tsv.gz), then the starter
 * catalog that ships with the app.
 */
function songCatalog(value: string | undefined, dbPath: string) {
  if (value !== undefined) return value.trim() || null;
  // An in-memory party (tests) has no data folder: no catalog unless asked.
  if (dbPath === ":memory:") return null;
  const dataDir = dirname(dbPath);
  const candidates = [
    join(dataDir, "songs.tsv"),
    join(dataDir, "songs.tsv.gz"),
    STARTER_CATALOG,
  ];
  return candidates.find(path => existsSync(path)) ?? null;
}

/** An http(s) origin, plus any path, without a trailing slash; "http://" is assumed. */
export function publicUrl(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error();
    if (url.username || url.password || url.search || url.hash) {
      console.warn(
        "[party] PUBLIC_URL: dropping its user name, password, query or #fragment"
      );
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    console.warn(
      "[party] PUBLIC_URL must be an address like http://192.168.1.50:3967; ignoring it"
    );
    return null;
  }
}

export function readConfig(env: Env = process.env): ServerConfig {
  const timeScale = positiveNumber(env.KARAOKE_TIME_SCALE, 1);
  const scaled = (ms: number) => Math.round(ms * timeScale);
  const dbPath = env.KARAOKE_DB || "data/karaoke.db";
  return {
    port: port(env.PORT, 3000),
    dbPath,
    perSingerLimit: nonNegativeInt(
      env.PER_SINGER_LIMIT,
      PARTY_RULES.perSingerLimit
    ),
    bumperMs: scaled(
      nonNegativeInt(env.NEXT_SONG_DURATION, PHASE_DURATIONS_MS.bumper)
    ),
    scoreMs: scaled(
      nonNegativeInt(env.RATING_ANIMATION_DURATION, PHASE_DURATIONS_MS.score)
    ),
    timeScale,
    adminPinHash: env.ADMIN_PIN_HASH?.trim() || null,
    roomCode: roomCode(env.ROOM_CODE),
    youtubeApiKey: env.YOUTUBE_API_KEY?.trim() || null,
    publicUrl: publicUrl(env.PUBLIC_URL),
    ytdlpPath:
      env.YTDLP_PATH === undefined ? "yt-dlp" : env.YTDLP_PATH.trim() || null,
    videoDir: env.KARAOKE_VIDEO_DIR?.trim() || join(dirname(dbPath), "videos"),
    videoCacheBytes: positiveInt(env.VIDEO_CACHE_MB, 2048) * 1024 * 1024,
    songCatalog: songCatalog(env.SONG_CATALOG, dbPath),
    songCatalogIndex:
      env.SONG_CATALOG_INDEX?.trim() ||
      join(dirname(dbPath), "song-catalog.db"),
  };
}

/** Grace windows scale with the time scale too, so tests don't wait 30 s. */
export function scaledGraceMs(config: ServerConfig): number {
  return Math.round(PARTY_RULES.disconnectGraceMs * config.timeScale);
}
