// @vitest-environment node
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { io as connect } from "socket.io-client";
import {
  CONTRACT_VERSION,
  CatalogSearchResultSchema,
  CATALOG_SEARCH,
} from "@karaoke/shared";
import { createParty, MOCK_CATALOG } from "../../packages/server/src/app.ts";
import { readConfig } from "../../packages/server/src/config.ts";
import {
  createHttpServer,
  type WebApp,
} from "../../packages/server/src/http/server.ts";

let server: Server | null = null;

// vitest.setup.ts stubs fetch for component tests; these talk to a real server.
beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(async () => {
  if (server) await new Promise(r => server!.close(r));
  server = null;
});

async function listen(web?: WebApp) {
  server = createHttpServer(MOCK_CATALOG.search, web);
  await new Promise<void>(r => server!.listen(0, r));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

describe("party HTTP routes", () => {
  it("answers the health check", async () => {
    const base = await listen();
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      contractVersion: CONTRACT_VERSION,
      version: expect.stringMatching(/^\S+$/),
      commit: expect.stringMatching(/^(unknown|[0-9a-f]{7})$/),
    });
  });

  it("reports unhealthy when the database doesn't answer", async () => {
    server = createHttpServer(MOCK_CATALOG.search, undefined, () => false);
    await new Promise<void>(r => server!.listen(0, r));
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://localhost:${port}/healthz`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false });
  });

  it("searches the catalog by title, artist or album", async () => {
    const base = await listen();
    const res = await fetch(`${base}/api/catalog/search?q=soundcheck`);
    const body = CatalogSearchResultSchema.parse(await res.json());
    expect(body.query).toBe("soundcheck");
    expect(body.tracks.map(t => t.title)).toEqual([
      "One Two One Two",
      "Quick Warm-Up",
    ]);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("lists the catalog for an empty query, up to the limit", async () => {
    const base = await listen();
    const all = CatalogSearchResultSchema.parse(
      await (await fetch(`${base}/api/catalog/search`)).json()
    );
    expect(all.tracks.length).toBeGreaterThan(10);
    expect(all.tracks.length).toBeLessThanOrEqual(CATALOG_SEARCH.limitDefault);
    const two = CatalogSearchResultSchema.parse(
      await (await fetch(`${base}/api/catalog/search?limit=2`)).json()
    );
    expect(two.tracks).toHaveLength(2);
  });

  it("refuses a bad query string with 400", async () => {
    const base = await listen();
    for (const qs of ["limit=0", "limit=abc", `q=${"x".repeat(101)}`]) {
      const res = await fetch(`${base}/api/catalog/search?${qs}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_PAYLOAD" });
    }
  });

  it("passes every other request to the web app, or 404s without one", async () => {
    const bare = await listen();
    expect((await fetch(`${bare}/tv`)).status).toBe(404);
    expect(
      (await fetch(`${bare}/api/catalog/search`, { method: "POST" })).status
    ).toBe(404);
    await new Promise(r => server!.close(r));

    const seen: string[] = [];
    const web: WebApp = {
      async handle(req, res) {
        seen.push(req.url ?? "");
        if (req.url === "/boom") throw new Error("render failed");
        res.writeHead(200).end("web");
      },
    };
    const base = await listen(web);
    expect(await (await fetch(`${base}/tv`)).text()).toBe("web");
    expect((await fetch(`${base}/boom`)).status).toBe(500);
    expect(seen).toEqual(["/tv", "/boom"]);
  });

  it("leaves Socket.IO upgrades to the party and sends others to the web app", async () => {
    const upgrades: string[] = [];
    const web: WebApp = {
      handle: async (_req, res) => void res.writeHead(200).end(),
      upgrade: async (req, socket) => {
        upgrades.push(req.url ?? "");
        socket.destroy();
      },
    };
    const base = await listen(web);
    const party = createParty({
      config: readConfig({ KARAOKE_DB: ":memory:" }),
      httpServer: server!,
    });
    const socket = connect(base, { transports: ["websocket"], forceNew: true });
    const reply = await socket.emitWithAck("join", {
      contractVersion: CONTRACT_VERSION,
      roomCode: party.room.state.roomCode,
      screen: "tv",
    });
    expect(reply.ok).toBe(true);
    await new Promise<void>(resolve => {
      const ws = new WebSocket(`${base.replace("http", "ws")}/_next/hmr`);
      ws.onerror = () => resolve();
      ws.onclose = () => resolve();
    });
    expect(upgrades).toEqual(["/_next/hmr"]);
    socket.close();
    await party.close();
    server = null;
  });
});
