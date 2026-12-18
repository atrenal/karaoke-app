// Wires one party together: SQLite store, host auth, room and Socket.IO gateway.
// Used by the standalone entry (main.ts) and by tests; PR 2b mounts Next on the
// same HTTP server.
import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { HostAuth } from "./auth/host-auth.ts";
import { resolveMockTrack, searchMockTracks } from "./catalog/mock.ts";
import {
  createRemoteSearch,
  type RemoteSearch,
} from "./catalog/remote-search.ts";
import { createRelatedFinder } from "./catalog/related.ts";
import { Songbook } from "./catalog/songbook.ts";
import { SongList } from "./catalog/songlist.ts";
import { YouTubeSource } from "./catalog/youtube.ts";
import { createYtDlpSearch } from "./catalog/ytdlp-search.ts";
import { YtDlpCache, type VideoFetcher } from "./media/video-cache.ts";
import { scaledGraceMs, type ServerConfig } from "./config.ts";
import type { CatalogSearch } from "./http/routes.ts";
import { attachGateway, type Gateway } from "./net/gateway.ts";
import { allowSameOrigin } from "./net/origin.ts";
import { Room } from "./room/core.ts";
import { findByToken } from "./room/guests.ts";
import { BUMPER_MIN_MS, type Track } from "@karaoke/shared";
import { realClock, type Clock, type TrackResolver } from "./room/types.ts";
import { openDb, type Db } from "./store/db.ts";
import { createRoomStore, loadRoom } from "./store/repo.ts";

/**
 * Where songs come from. `search` covers the local sources (mock now, local files
 * later) and is open; `remote` is YouTube, guarded (catalog/remote-search.ts).
 */
export type Catalog = {
  resolve: TrackResolver;
  search: CatalogSearch;
  remote?: RemoteSearch;
  /** A song joined the queue. */
  queued?: (track: Track) => void;
};

export const MOCK_CATALOG: Catalog = {
  resolve: resolveMockTrack,
  search: searchMockTracks,
};

/**
 * Mock plus YouTube: each track id names its source, which resolves it. YouTube
 * songs queued before are in the songbook, found by name first in local search.
 */
function defaultCatalog(
  youtube: YouTubeSource,
  songbook: Songbook,
  isMember: (token: string) => boolean,
  now: () => number
): Catalog {
  const search: CatalogSearch = (query, limit) =>
    [...songbook.search(query, limit), ...searchMockTracks(query, limit)].slice(
      0,
      limit
    );
  return {
    resolve: id =>
      id.startsWith("youtube:")
        ? (youtube.resolve(id) ?? songbook.resolve(id))
        : resolveMockTrack(id),
    search,
    remote: createRemoteSearch({ youtube, local: search, isMember, now }),
    queued: track => songbook.remember(track),
  };
}

export type Party = {
  db: Db;
  catalog: Catalog;
  songList: SongList;
  videos?: VideoFetcher;
  room: Room;
  auth: HostAuth;
  io: Server;
  gateway: Gateway;
  close(): Promise<void>;
};

export type PartyOptions = {
  config: ServerConfig;
  httpServer: HttpServer;
  clock?: Clock;
  catalog?: Catalog;
  /** YouTube's HTTP calls; tests pass a fake. */
  fetch?: typeof fetch;
  /** The yt-dlp fallback; tests pass a fake. */
  videos?: VideoFetcher;
  /** The song catalog; tests pass one built inline. */
  songList?: SongList;
};

function videoCache(config: ServerConfig): YtDlpCache | undefined {
  if (!config.ytdlpPath) return undefined;
  return new YtDlpCache({
    dir: config.videoDir,
    bin: config.ytdlpPath,
    maxBytes: config.videoCacheBytes,
    log: message => console.warn(message),
  });
}

export function createParty(options: PartyOptions): Party {
  const { config, httpServer } = options;
  const clock = options.clock ?? realClock;
  const db = openDb(config.dbPath);
  const auth = new HostAuth(db, config.adminPinHash);
  const isMember = (token: string) =>
    Boolean(findByToken(room, token)) || auth.isHost(token, clock.now());
  const youtube = new YouTubeSource({
    db,
    apiKey: config.youtubeApiKey,
    now: () => clock.now(),
    fetch: options.fetch,
    log: message => console.warn(message),
    // Built now, asked later: the room below holds the host's switch.
    keyless: config.ytdlpPath
      ? createYtDlpSearch({
          bin: config.ytdlpPath,
          enabled: () => room.state.keylessSearch && Boolean(videos?.available),
        })
      : undefined,
  });
  const songbook = new Songbook(db, () => clock.now());
  const catalog =
    options.catalog ??
    defaultCatalog(youtube, songbook, isMember, () => clock.now());
  const songList =
    options.songList ??
    new SongList({
      source: config.songCatalog,
      indexPath: config.songCatalogIndex,
      log: message => console.log(message),
      onChange: () => room.changed(),
    });
  const cache = options.videos ? undefined : videoCache(config);
  const videos = options.videos ?? cache;
  const room: Room = new Room(
    {
      clock,
      store: createRoomStore(db),
      resolveTrack: catalog.resolve,
      videos,
      log: message => console.warn(message),
      onQueued: catalog.queued,
      findRelated: createRelatedFinder({
        youtube,
        songbook,
        log: message => console.warn(message),
      }),
      perSingerLimit: config.perSingerLimit,
      bumperMs: config.bumperMs,
      scoreMs: config.scoreMs,
      graceMs: scaledGraceMs(config),
      bumperMinMs: Math.round(BUMPER_MIN_MS * config.timeScale),
      roomCode: config.roomCode,
      songList,
    },
    loadRoom(db)
  );
  // yt-dlp is looked for in the background; hosts see the setting once it's found.
  void cache?.probe().then(() => {
    if (!cache.available) return;
    console.log(
      "[videos] yt-dlp found: hosts can switch the video fallback on"
    );
    room.changed();
  });
  if (!options.songList) void songList.start();
  const io = new Server(httpServer, {
    serveClient: false,
    // Other upgrades (Next's dev hot reload) are left alone, not destroyed.
    destroyUpgrade: false,
    // No CORS headers, and sockets from other sites are refused outright.
    cors: { origin: false },
    allowRequest: allowSameOrigin,
    // Every client event is a few hundred bytes; refuse anything far bigger.
    maxHttpBufferSize: 64 * 1024,
  });
  const gateway = attachGateway(io, room, auth, db);
  return {
    db,
    catalog,
    songList,
    videos,
    room,
    auth,
    io,
    gateway,
    async close() {
      room.dispose();
      songList.close();
      await io.close();
      db.close();
    },
  };
}
