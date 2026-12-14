// One HTTP server for everything: the party's own routes first, then the web app
// (Next.js) for every other request. Socket.IO attaches to the same server.
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import {
  handlePartyRoute,
  type CatalogRoutes,
  type CatalogSearch,
} from "./routes.ts";

export type WebApp = {
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
  upgrade?(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
};

/** Without a web app (tests, `party:server`), unknown paths get a plain 404. */
const NO_WEB_APP: WebApp = {
  async handle(_req, res) {
    res.writeHead(404).end();
  },
};

export const SOCKET_PATH = "/socket.io/";

export function createHttpServer(
  search: CatalogSearch | CatalogRoutes,
  web: WebApp = NO_WEB_APP,
  healthy?: () => boolean
): Server {
  const server = createServer((req, res) => {
    if (handlePartyRoute(req, res, search, healthy)) return;
    web.handle(req, res).catch(error => {
      console.error("[party] request failed:", req.url, error);
      if (!res.headersSent) res.writeHead(500);
      res.end("internal server error");
    });
  });
  // Socket.IO owns its own path; any other upgrade (Next's hot reload) goes to Next.
  if (web.upgrade) {
    const upgrade = web.upgrade.bind(web);
    server.on("upgrade", (req, socket, head) => {
      if (req.url?.startsWith(SOCKET_PATH)) return;
      upgrade(req, socket, head).catch(() => socket.destroy());
    });
  }
  return server;
}
