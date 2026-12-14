// Server settings, read once from env. Everything has a safe default so the server
// boots with no configuration at all.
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

export function readConfig(env: Env = process.env): ServerConfig {
  const timeScale = positiveNumber(env.KARAOKE_TIME_SCALE, 1);
  const scaled = (ms: number) => Math.round(ms * timeScale);
  return {
    port: port(env.PORT, 3000),
    dbPath: env.KARAOKE_DB || "data/karaoke.db",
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
  };
}

/** Grace windows scale with the time scale too, so tests don't wait 30 s. */
export function scaledGraceMs(config: ServerConfig): number {
  return Math.round(PARTY_RULES.disconnectGraceMs * config.timeScale);
}
