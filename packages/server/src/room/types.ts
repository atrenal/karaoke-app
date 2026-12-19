import type {
  Announcement,
  Avatar,
  CrowdBaseline,
  Download,
  HistoryEntry,
  LastScore,
  PhaseState,
  QueueItem,
  Track,
} from "@karaoke/shared";
import type { VideoFetcher } from "../media/video-cache.ts";

/** A guest as the server stores it. Only the token's hash is kept. */
export type GuestRecord = {
  id: string;
  tokenHash: string;
  name: string;
  avatarEmoji: Avatar;
  color: string;
  joinedAt: number;
  lastSeenAt: number;
};

export type RoomState = {
  roomCode: string;
  phase: PhaseState;
  /** Ordered. The on-stage item, if any, is always first. */
  queue: QueueItem[];
  guests: Map<string, GuestRecord>;
  /** Guests' songs waiting for the host's approval, oldest first. */
  requests: QueueItem[];
  approvalRequired: boolean;
  /** The host switched the yt-dlp fallback on (fallback.ts). */
  videoFallback: boolean;
  /** The host switched keyless YouTube search (yt-dlp) on. */
  keylessSearch: boolean;
  /** The host chose to play every YouTube song from a yt-dlp copy (fallback.ts). */
  forceYtdlp: boolean;
  /** Played videos the yt-dlp cache keeps (prefetch.ts). */
  videoCacheSongs: number;
  /** A forced song yt-dlp couldn't give us, now in the embedded player. Memory only. */
  embedBackupItemId: string | null;
  /** The fallback's work on the song on stage. Memory only. */
  download: Download | null;
  /** Songs never wait for the host (see autoplay.ts). */
  autoplay: boolean;
  /** The host pressed Stop: autoplay waits until a song is added. Stored. */
  heldByHost: boolean;
  /** Party DJ: a related song plays when the queue runs out (auto-dj.ts). */
  autoDj: boolean;
  /** Guests may play soundboard sounds on the TV. */
  soundboard: boolean;
  /** The main TV plays music between songs (gap-music.ts). Stored. */
  gapMusic: boolean;
  /** Last call: guests can't add songs (admin-commands.ts). Stored. */
  queueLocked: boolean;
  /** The host's message on the TVs. Memory only. */
  announcement: Announcement | null;
  /** Guests browse the song catalog. On unless the host turned it off. */
  songCatalog: boolean;
  lastScore: LastScore | null;
  /** How this party usually reacts; songs score against it. Stored. */
  crowd: CrowdBaseline;
  scoresVersion: number;
  /** In effect now: the host's setting, else the server default. */
  durations: { bumperMs: number; scoreMs: number };
};

/** Everything the room needs from the outside world. Injected so tests control time. */
export type Clock = {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Looks up a track by id. Mock now; YouTube and local sources plug in later. */
export type TrackResolver = (trackId: string) => Track | undefined;

/**
 * A song like `seed` for the Party DJ, or null. `played` are the party's recent
 * songs, newest last: the answer is none of them.
 */
export type FindRelated = (
  seed: Track,
  played: readonly Track[]
) => Promise<Track | null>;

/** Persistence the room writes through. Implemented over SQLite in store/repo.ts. */
export type RoomStore = {
  /** Runs fn so that every write it makes commits together, or none does. */
  atomic<T>(fn: () => T): T;
  saveGuest(guest: GuestRecord): void;
  saveQueue(queue: readonly QueueItem[]): void;
  appendHistory(entry: HistoryEntry): void;
  /** A finished song by its queue item id, or null. */
  findHistory(queueItemId: string): HistoryEntry | null;
  saveMeta(key: MetaKey, value: string): void;
  /** Ends every current guest, or just guestId: kept for history, not loaded again. */
  retireGuests(at: number, guestId?: string): void;
};

export const META_KEYS = {
  roomCode: "room_code",
  pinHash: "pin_hash",
  volume: "volume",
  muted: "muted",
  scoresVersion: "scores_version",
  lastScore: "last_score",
  snapshotVersion: "snapshot_version",
  bumperMs: "bumper_ms",
  scoreMs: "score_ms",
  approvalRequired: "approval_required",
  soundboard: "soundboard",
  songCatalog: "song_catalog",
  requests: "song_requests",
  videoFallback: "video_fallback",
  keylessSearch: "keyless_search",
  forceYtdlp: "force_ytdlp",
  videoCacheSongs: "video_cache_songs",
  autoplay: "autoplay",
  heldByHost: "held_by_host",
  autoDj: "auto_dj",
  gapMusic: "gap_music",
  crowdBaseline: "crowd_baseline",
  pinOff: "pin_off",
  queueLocked: "queue_locked",
} as const;
export type MetaKey = (typeof META_KEYS)[keyof typeof META_KEYS];

/** What a room needs from the server around it. */
export type RoomDeps = {
  clock: Clock;
  store: RoomStore;
  resolveTrack: TrackResolver;
  /** yt-dlp, for videos YouTube won't play embedded (fallback.ts). */
  videos?: VideoFetcher;
  log?: (message: string) => void;
  /** A song like the seed that hasn't played lately, for the Party DJ (auto-dj.ts). */
  findRelated?: FindRelated;
  /** A song joined the queue (the songbook keeps YouTube ones). */
  onQueued?: (track: Track) => void;
  /** 0 means no limit. */
  perSingerLimit: number;
  /** Server defaults; the host's setting (state.durations) wins. */
  bumperMs: number;
  scoreMs: number;
  graceMs: number;
  /** Shortest "up next" screen once the video is ready (scaled in tests). */
  bumperMinMs?: number;
  /** From ROOM_CODE: replaces the stored room code. */
  roomCode?: string | null;
  /** The song catalog file (catalog/songlist.ts); absent means none. */
  songList?: { readonly available: boolean };
};
