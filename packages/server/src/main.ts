// Standalone party server: `npm run party:server`. Socket.IO plus a health check,
// with no Next.js yet (PR 2b serves the app from the same process).
import { createServer } from "node:http";
import { createParty } from "./app.ts";
import { readConfig } from "./config.ts";

const config = readConfig();
const httpServer = createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(404).end();
});
const party = createParty({ config, httpServer });

httpServer.listen(config.port, () => {
  console.log(
    `[party] room ${party.room.state.roomCode} on :${config.port} (db ${config.dbPath})`
  );
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void party.close().then(() => httpServer.close(() => process.exit(0)));
  });
}
