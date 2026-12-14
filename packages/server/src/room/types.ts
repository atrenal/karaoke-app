import type {
  Avatar,
  Download,
  HistoryEntry,
  LastScore,
  PhaseState,
  QueueItem,
  Track,
} from "@karaoke/shared";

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
  /** The fallback's work on the song on stage. Memory only. */
  download: Download | null;
  lastScore: LastScore | null;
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

/** Persistence the room writes through. Implemented over SQLite in store/repo.ts. */
export type RoomStore = {
  /** Runs fn so that every write it makes commits together, or none does. */
  atomic<T>(fn: () => T): T;
  saveGuest(guest: GuestRecord): void;
  saveQueue(queue: readonly QueueItem[]): void;
  appendHistory(entry: HistoryEntry): void;
  saveMeta(key: MetaKey, value: string): void;
  /** Ends every current guest: kept for history, not loaded again. */
  retireGuests(at: number): void;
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
  requests: "song_requests",
  videoFallback: "video_fallback",
  keylessSearch: "keyless_search",
} as const;
export type MetaKey = (typeof META_KEYS)[keyof typeof META_KEYS];
