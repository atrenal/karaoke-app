// The app's single process: `npm run dev` / `npm start`. Boots Next.js, then serves
// it, the party's HTTP routes and Socket.IO from one HTTP server.
// `npm run party:server` runs the same server without the web app.
import nextModule from "next";
import { createParty, MOCK_CATALOG } from "./app.ts";
import { readConfig } from "./config.ts";
import { createHttpServer, type WebApp } from "./http/server.ts";

// Node's ESM loader hands us next's CommonJS export, which is the factory itself;
// TypeScript under nodenext types the import as the module namespace instead.
type CreateNext = (typeof import("next/dist/server/next.js"))["default"];
const next = nextModule as unknown as CreateNext;

const withWeb = !process.argv.includes("--no-web");
const dev = process.env.NODE_ENV !== "production";
const config = readConfig();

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

const httpServer = createHttpServer(MOCK_CATALOG.search, await webApp());
const party = createParty({ config, httpServer, catalog: MOCK_CATALOG });

httpServer.listen(config.port, () => {
  console.log(
    `[party] room ${party.room.state.roomCode} on :${config.port} (db ${config.dbPath}${withWeb ? "" : ", no web app"})`
  );
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void party.close().then(() => httpServer.close(() => process.exit(0)));
  });
}
