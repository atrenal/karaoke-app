// The app's single process: `npm run dev` / `npm start`. Boots Next.js, then serves
// it, the party's HTTP routes and Socket.IO from one HTTP server.
// `npm run party:server` runs the same server without the web app.
import { networkInterfaces } from "node:os";
import nextModule from "next";
import { createParty } from "./app.ts";
import type { SongListQuery } from "@karaoke/shared";
import { createSongsRoute } from "./catalog/songlist-route.ts";
import { readConfig } from "./config.ts";
import {
  LogBook,
  logFilePath,
  teeConsole,
  watchCrashes,
} from "./diagnostics/log-book.ts";
import {
  createJoinAddress,
  isolated,
  lanAddress,
  publicUrlProblem,
  runningInContainer,
} from "./http/join-address.ts";
import { createHttpServer, type WebApp } from "./http/server.ts";
import { readHistory } from "./store/history.ts";

// Node's ESM loader hands us next's CommonJS export, which is the factory itself;
// TypeScript under nodenext types the import as the module namespace instead.
type CreateNext = (typeof import("next/dist/server/next.js"))["default"];
const next = nextModule as unknown as CreateNext;

/** How long a graceful shutdown may take before the process exits anyway. */
const SHUTDOWN_GRACE_MS = 5_000;

const withWeb = !process.argv.includes("--no-web");
const dev = process.env.NODE_ENV !== "production";
const config = readConfig();
// Every console line from here on also lands in the host's "Copy logs" report.
const logs = new LogBook({ file: logFilePath(config.dbPath) });
teeConsole(logs);
watchCrashes(logs);

async function webApp(): Promise<WebApp | undefined> {
  if (!withWeb) return undefined;
  const app = next({ dev, hostname: "localhost", port: config.port });
  await app.prepare();
  const handle = app.getRequestHandler();
  const upgrade = app.getUpgradeHandler();
  return {
    handle: (req, res) => handle(req, res),
    upgrade: (req, socket, head) => upgrade(req, socket, head),
  };
}

/** True while the database answers a query. */
function dbAnswers(): boolean {
  try {
    party.db.prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

// The party is created after the server it attaches to, so search reaches it lazily.
// Built once the party exists (below); the route reaches it lazily.
let songsRoute: ReturnType<typeof createSongsRoute> | null = null;
function songs(query: SongListQuery, address: string) {
  songsRoute ??= createSongsRoute({
    list: party.songList,
    enabled: () => party.room.state.songCatalog,
    now: () => Date.now(),
    log: message => console.warn(message),
  });
  return songsRoute(query, address);
}

const httpServer = createHttpServer(
  {
    local: (query, limit) => party.catalog.search(query, limit),
    remote: request => party.catalog.remote!(request),
    videoPath: file => party.videos?.path(file) ?? null,
    history: (limit, before) => readHistory(party.db, limit, before),
    songs: (query, address) => songs(query, address),
    joinAddress: createJoinAddress({
      publicUrl: config.publicUrl,
      port: config.port,
    }),
    logs: {
      book: logs,
      isHost: token => party.auth.isHost(token, Date.now()),
    },
  },
  await webApp(),
  dbAnswers
);
const party = createParty({ config, httpServer });
if (!config.youtubeApiKey) {
  console.log(
    "[party] no YOUTUBE_API_KEY: guests can add YouTube songs by link, not search"
  );
}

httpServer.on("error", error => {
  console.error(`[party] can't listen on :${config.port}:`, error.message);
  process.exit(1);
});
httpServer.listen(config.port, () => {
  console.log(
    `[party] listening on :${config.port} (db ${config.dbPath}${withWeb ? "" : ", no web app"})`
  );
  // The TV and admin screens need the room code (or the host PIN) to join.
  const code = party.room.state.roomCode;
  console.log(
    `[party] room code ${code}: open /tv?room=${code} on the TV and /admin?room=${code} for host controls`
  );
  logPhoneAddress(code);
});

/** Where phones join: PUBLIC_URL, this computer's Wi-Fi address, or how to set it. */
function logPhoneAddress(code: string) {
  const problem = config.publicUrl && publicUrlProblem(config.publicUrl);
  if (problem) console.warn(`[party] ${problem}`);
  if (config.publicUrl && !problem) {
    console.log(`[party] phones join at ${config.publicUrl}/?room=${code}`);
    return;
  }
  const nics = networkInterfaces();
  const lan = isolated(nics, runningInContainer()) ? null : lanAddress(nics);
  console.log(
    lan
      ? `[party] phones join at http://${lan}:${config.port}/?room=${code}`
      : "[party] set PUBLIC_URL (like http://192.168.1.50:3967) so the TV's QR code shows your Wi-Fi address"
  );
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    // Open sockets or a stuck close mustn't hold `docker stop` for its full timeout.
    setTimeout(() => {
      console.error("[party] shutdown timed out; exiting");
      process.exit(1);
    }, SHUTDOWN_GRACE_MS).unref();
    void party.close().then(() => {
      httpServer.closeAllConnections();
      process.exit(0);
    });
  });
}
