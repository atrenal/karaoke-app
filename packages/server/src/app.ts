// Wires one party together: SQLite store, host auth, room and Socket.IO gateway.
// Used by the standalone entry (main.ts) and by tests; PR 2b mounts Next on the
// same HTTP server.
import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { HostAuth } from "./auth/host-auth.ts";
import { resolveMockTrack, searchMockTracks } from "./catalog/mock.ts";
import { scaledGraceMs, type ServerConfig } from "./config.ts";
import type { CatalogSearch } from "./http/routes.ts";
import { attachGateway, type Gateway } from "./net/gateway.ts";
import { allowSameOrigin } from "./net/origin.ts";
import { Room } from "./room/core.ts";
import { realClock, type Clock, type TrackResolver } from "./room/types.ts";
import { openDb, type Db } from "./store/db.ts";
import { createRoomStore, loadRoom } from "./store/repo.ts";

/** Where songs come from: mock now, YouTube and local files later. */
export type Catalog = { resolve: TrackResolver; search: CatalogSearch };

export const MOCK_CATALOG: Catalog = {
  resolve: resolveMockTrack,
  search: searchMockTracks,
};

export type Party = {
  db: Db;
  catalog: Catalog;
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
};

export function createParty(options: PartyOptions): Party {
  const { config, httpServer } = options;
  const catalog = options.catalog ?? MOCK_CATALOG;
  const db = openDb(config.dbPath);
  const auth = new HostAuth(db, config.adminPinHash);
  const room = new Room(
    {
      clock: options.clock ?? realClock,
      store: createRoomStore(db),
      resolveTrack: catalog.resolve,
      perSingerLimit: config.perSingerLimit,
      bumperMs: config.bumperMs,
      scoreMs: config.scoreMs,
      graceMs: scaledGraceMs(config),
      roomCode: config.roomCode,
    },
    loadRoom(db)
  );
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
    room,
    auth,
    io,
    gateway,
    async close() {
      room.dispose();
      await io.close();
      db.close();
    },
  };
}
