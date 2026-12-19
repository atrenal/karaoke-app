// Reads the room back at boot. The database is the party's only copy of its
// state and can be damaged (a crash mid-write, a hand edit, an old version), so
// nothing here may throw: bad rows are dropped with a log line and meta values are
// clamped to sane defaults. A crash here would boot-loop a container on restart.
import {
  PARTY_DJ,
  CROWD_BASELINE_START,
  ColorSchema,
  CrowdBaselineSchema,
  GuestIdSchema,
  LastScoreSchema,
  PHASE_DURATIONS_MS,
  VIDEO_CACHE_SONGS,
  QueueItemSchema,
  RoomCodeSchema,
  normalizeAvatar,
  type CrowdBaseline,
  type LastScore,
  type QueueItem,
} from "@karaoke/shared";
import type { Db } from "./db.ts";
import { META_KEYS, type GuestRecord } from "../room/types.ts";

export type RoomMeta = {
  /** Null when missing or malformed: the room makes a new one. */
  roomCode: string | null;
  volume: number;
  muted: boolean;
  scoresVersion: number;
  lastScore: LastScore | null;
  /** The party's crowd baseline; the start value when missing or malformed. */
  crowdBaseline: CrowdBaseline;
  /** Host-set phase lengths; null means the server default. */
  bumperMs: number | null;
  scoreMs: number | null;
  approvalRequired: boolean;
  videoFallback: boolean;
  keylessSearch: boolean;
  forceYtdlp: boolean;
  videoCacheSongs: number;
  /** On unless the host turned it off. */
  autoplay: boolean;
  /** The host pressed Stop and nothing has played since. */
  heldByHost: boolean;
  soundboard: boolean;
  queueLocked: boolean;
  /** On unless the host turned it off. */
  autoDj: boolean;
  gapMusic: boolean;
  /** On unless the host turned it off. */
  songCatalog: boolean;
};

export type LoadedRoom = {
  meta: RoomMeta;
  guests: GuestRecord[];
  queue: QueueItem[];
  /** Songs waiting for approval (stored as JSON in meta). */
  requests: QueueItem[];
};

export type Warn = (message: string) => void;
const defaultWarn: Warn = message => console.warn(`[party] ${message}`);

type GuestRow = Record<string, unknown>;
type QueueRow = Record<string, unknown>;

function parseJson(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function finite(value: unknown): number | null {
  const n =
    typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function readMeta(raw: Map<string, string>): RoomMeta {
  const code = RoomCodeSchema.safeParse(raw.get(META_KEYS.roomCode) ?? "");
  const volume = finite(raw.get(META_KEYS.volume));
  const scores = finite(raw.get(META_KEYS.scoresVersion));
  const lastScore = LastScoreSchema.safeParse(
    parseJson(raw.get(META_KEYS.lastScore))
  );
  const crowd = CrowdBaselineSchema.safeParse(
    parseJson(raw.get(META_KEYS.crowdBaseline))
  );
  return {
    roomCode: code.success ? code.data : null,
    volume: volume === null ? 1 : Math.min(1, Math.max(0, volume)),
    muted: raw.get(META_KEYS.muted) === "true",
    scoresVersion: scores === null ? 0 : Math.max(0, Math.floor(scores)),
    lastScore: lastScore.success ? lastScore.data : null,
    crowdBaseline: crowd.success ? crowd.data : { ...CROWD_BASELINE_START },
    bumperMs: phaseMs(raw.get(META_KEYS.bumperMs)),
    scoreMs: phaseMs(raw.get(META_KEYS.scoreMs)),
    approvalRequired: raw.get(META_KEYS.approvalRequired) === "true",
    videoFallback: raw.get(META_KEYS.videoFallback) === "true",
    keylessSearch: raw.get(META_KEYS.keylessSearch) === "true",
    forceYtdlp: raw.get(META_KEYS.forceYtdlp) === "true",
    videoCacheSongs: cacheSongs(raw.get(META_KEYS.videoCacheSongs)),
    autoplay: raw.get(META_KEYS.autoplay) !== "false",
    heldByHost: raw.get(META_KEYS.heldByHost) === "true",
    soundboard: raw.get(META_KEYS.soundboard) === "true",
    queueLocked: raw.get(META_KEYS.queueLocked) === "true",
    autoDj: raw.get(META_KEYS.autoDj) !== "false",
    gapMusic: raw.get(META_KEYS.gapMusic) !== "false",
    songCatalog: raw.get(META_KEYS.songCatalog) !== "false",
  };
}

/** The stored number of cached videos, or the default when unset or damaged. */
function cacheSongs(value: string | undefined): number {
  const n = finite(value);
  const { min, max } = VIDEO_CACHE_SONGS;
  if (n === null || !Number.isInteger(n) || n < min || n > max)
    return VIDEO_CACHE_SONGS.default;
  return n;
}

/** A stored phase length in range, or null (unset, cleared or damaged). */
function phaseMs(value: string | undefined): number | null {
  const n = finite(value);
  if (n === null || !Number.isInteger(n)) return null;
  return n >= 0 && n <= PHASE_DURATIONS_MS.max ? n : null;
}

function guestFromRow(row: GuestRow): GuestRecord | null {
  const joinedAt = typeof row.joined_at === "number" ? row.joined_at : null;
  const lastSeenAt =
    typeof row.last_seen_at === "number" ? row.last_seen_at : joinedAt;
  const valid =
    GuestIdSchema.safeParse(row.id).success &&
    ColorSchema.safeParse(row.color).success &&
    typeof row.token_hash === "string" &&
    row.token_hash.length > 0 &&
    typeof row.name === "string" &&
    row.name.length > 0 &&
    joinedAt !== null;
  if (!valid) return null;
  return {
    id: row.id as string,
    tokenHash: row.token_hash as string,
    name: row.name as string,
    avatarEmoji: normalizeAvatar(row.avatar),
    color: row.color as string,
    joinedAt: joinedAt,
    lastSeenAt: lastSeenAt ?? joinedAt,
  };
}

function itemFromRow(row: QueueRow): QueueItem | null {
  const parsed = QueueItemSchema.safeParse({
    id: row.id,
    track: parseJson(row.track),
    guestId: row.guest_id,
    singer: parseJson(row.singer),
    addedAt: row.added_at,
    status: row.status,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Guests that parse; queue items that parse, belong to a known guest and aren't
 * duplicates. Rows are dropped from what the room sees; the room's first save
 * then removes them from the database too.
 */
export function loadRoom(db: Db, warn: Warn = defaultWarn): LoadedRoom {
  const raw = new Map<string, string>();
  for (const row of db.prepare("SELECT key, value FROM meta").all()) {
    const { key, value } = row as { key: string; value: unknown };
    if (typeof value === "string") raw.set(key, value);
  }

  const guestRows = db
    .prepare("SELECT * FROM guests WHERE left_at IS NULL ORDER BY joined_at")
    .all() as GuestRow[];
  const guests = guestRows.flatMap(row => guestFromRow(row) ?? []);
  if (guests.length < guestRows.length) {
    warn(`ignored ${guestRows.length - guests.length} damaged guest row(s)`);
  }

  // The Party DJ's songs belong to no guest who loads (room/auto-dj.ts).
  const known = new Set([PARTY_DJ.guestId, ...guests.map(g => g.id)]);
  const seen = new Set<string>();
  const queueRows = db
    .prepare("SELECT * FROM queue_items ORDER BY pos")
    .all() as QueueRow[];
  const queue = queueRows.flatMap(row => {
    const item = itemFromRow(row);
    if (!item || !known.has(item.guestId) || seen.has(item.id)) return [];
    seen.add(item.id);
    return [item];
  });
  if (queue.length < queueRows.length) {
    warn(`dropped ${queueRows.length - queue.length} damaged queue row(s)`);
  }
  const requests = storedRequests(raw.get(META_KEYS.requests)).filter(r => {
    if (!known.has(r.guestId) || seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
  return { meta: readMeta(raw), guests, queue, requests };
}

/** Requests that parse; anything else is dropped (the room saves them back). */
function storedRequests(text: string | undefined): QueueItem[] {
  const list = parseJson(text);
  if (!Array.isArray(list)) return [];
  return list.flatMap(r => {
    const parsed = QueueItemSchema.safeParse(r);
    return parsed.success ? [parsed.data] : [];
  });
}
