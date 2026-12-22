// Builds the room as one recipient may see it. Phones get the hidden window: songs
// past the first comingSoonCount never leave the server except as singer names.
import {
  CONTRACT_VERSION,
  PARTY_RULES,
  type HiddenSinger,
  type HostSession,
  type QueueItem,
  type QueueView,
  type RoomSnapshot,
  type Screen,
} from "@karaoke/shared";
import type { Room } from "./core.ts";
import { isOnline } from "./guests.ts";
import { etaAt } from "./queue-commands.ts";
import { pendingItems } from "./queue-ops.ts";
import type { RoomDeps } from "./types.ts";
import { skipVoteView } from "./vote-skip.ts";

/** A host setting that needs yt-dlp: "unavailable" while the server has none. */
function ytdlpSetting(
  deps: RoomDeps,
  on: boolean
): "unavailable" | "on" | "off" {
  if (!deps.videos?.available) return "unavailable";
  return on ? "on" : "off";
}

export type Viewer = {
  clientId: string;
  screen: Screen;
  guestId: string | null;
  isHost: boolean;
};

export function guestQueueView(room: Room, guestId: string | null): QueueView {
  const pending = pendingItems(room.state.queue);
  const window = PARTY_RULES.comingSoonCount;
  const hidden = pending.slice(window);
  const mine = hidden.flatMap((item, k) =>
    item.guestId === guestId
      ? [{ item, position: window + k + 1, etaAt: etaAt(room, window + k) }]
      : []
  );
  return {
    scope: "guest",
    upcoming: pending.slice(0, window),
    mine,
    later: hiddenSingers(hidden.filter(i => i.guestId !== guestId)),
    total: pending.length,
  };
}

function hiddenSingers(items: readonly QueueItem[]): HiddenSinger[] {
  const byGuest = new Map<string, HiddenSinger>();
  for (const item of items) {
    const entry = byGuest.get(item.guestId);
    if (entry) entry.songs += 1;
    else byGuest.set(item.guestId, { ...item.singer, songs: 1 });
  }
  return [...byGuest.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function currentItem(room: Room): QueueItem | null {
  const { phase } = room.state.phase;
  if (phase === "bumper" || phase === "song") return room.current();
  return phase === "score" ? room.scoredItem : null;
}

/** What the gateway knows about host rights: the PIN setting and host devices. */
export type HostView = { pinRequired: boolean; hosts: HostSession[] };
const NO_HOSTS: HostView = { pinRequired: true, hosts: [] };

/** The host's announcement while it still shows. */
function announcement(room: Room) {
  const shown = room.state.announcement;
  return shown && shown.until > room.now() ? shown : null;
}

export function buildSnapshot(
  room: Room,
  viewer: Viewer,
  version: number,
  pinSet: boolean,
  hostView: HostView = NO_HOSTS
): RoomSnapshot {
  const { state, deps } = room;
  const seesAll = viewer.screen === "tv" || viewer.isHost;
  const tvRole =
    viewer.screen === "tv" ? room.tv.roleOf(viewer.clientId) : null;
  return {
    version,
    serverNow: room.now(),
    contractVersion: CONTRACT_VERSION,
    roomCode: state.roomCode,
    phase: state.phase,
    currentItem: currentItem(room),
    queue: seesAll
      ? { scope: "full", items: pendingItems(state.queue) }
      : guestQueueView(room, viewer.guestId),
    requests: viewer.isHost
      ? state.requests
      : state.requests.filter(
          r => viewer.guestId !== null && r.guestId === viewer.guestId
        ),
    guests: [...state.guests.values()].map(g => ({
      id: g.id,
      name: g.name,
      avatarEmoji: g.avatarEmoji,
      color: g.color,
      online: isOnline(room, g.id),
    })),
    skipVote: skipVoteView(room, viewer.guestId),
    lastScore: state.lastScore,
    scoresVersion: state.scoresVersion,
    download:
      state.download?.queueItemId === state.phase.currentItemId
        ? state.download
        : null,
    tvs: room.tv.list(viewer.clientId).filter(t => viewer.isHost || t.you),
    hosts: viewer.isHost ? hostView.hosts : [],
    announcement: announcement(room),
    you: {
      guestId: viewer.guestId,
      screen: viewer.screen,
      isHost: viewer.isHost,
      tvRole,
    },
    durations: state.durations,
    rules: {
      perSingerLimit: deps.perSingerLimit,
      comingSoonCount: PARTY_RULES.comingSoonCount,
      pinSet,
      pinRequired: hostView.pinRequired,
      queueLocked: state.queueLocked,
      approvalRequired: state.approvalRequired,
      videoFallback: ytdlpSetting(deps, state.videoFallback),
      videoCacheBytes: deps.videos?.bytes ?? 0,
      videoCacheSongs: state.videoCacheSongs,
      keylessSearch: ytdlpSetting(deps, state.keylessSearch),
      forceYtdlp: ytdlpSetting(deps, state.forceYtdlp),
      autoplay: state.autoplay,
      autoDj: state.autoDj,
      soundboard: state.soundboard,
      gapMusic: state.gapMusic,
      songCatalog: !deps.songList?.available
        ? "unavailable"
        : state.songCatalog
          ? "on"
          : "off",
    },
  };
}
