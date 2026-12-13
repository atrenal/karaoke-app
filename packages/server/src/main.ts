// Standalone party server: `npm run party:server`. Socket.IO plus a health check,
// with no Next.js yet (PR 2b serves the app from the same process).
import { createServer } from "node:http";
import { createParty } from "./app.ts";
import { readConfig } from "./config.ts";

/** How long a graceful shutdown may take before the process exits anyway. */
const SHUTDOWN_GRACE_MS = 5_000;

const config = readConfig();
const httpServer = createServer((req, res) => {
  if (req.url === "/healthz") {
    // Healthy means the database answers, not just that the process is up.
    let ok = true;
    try {
      party.db.prepare("SELECT 1").get();
    } catch {
      ok = false;
    }
    res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok }));
    return;
  }
  res.writeHead(404).end();
});
const party = createParty({ config, httpServer });

httpServer.on("error", error => {
  console.error(`[party] can't listen on :${config.port}:`, error.message);
  process.exit(1);
});
httpServer.listen(config.port, () => {
  console.log(`[party] listening on :${config.port} (db ${config.dbPath})`);
});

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
