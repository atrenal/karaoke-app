import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import {
  RoomSnapshotSchema,
  snapshotViolations,
  type RoomSnapshot,
} from "@karaoke/shared";
import { createParty, type Party } from "../../packages/server/src/app.ts";
import { readConfig } from "../../packages/server/src/config.ts";
import { FakeClock } from "./helpers.ts";

export type Client = {
  socket: Socket;
  snapshots: RoomSnapshot[];
  errors: unknown[];
  call(event: string, payload?: unknown): Promise<any>;
  latest(): RoomSnapshot;
  waitFor(predicate: (s: RoomSnapshot) => boolean): Promise<RoomSnapshot>;
};

export type Harness = {
  party: Party;
  clock: FakeClock;
  /** Base URL of the server, for tests that open their own sockets. */
  url: string;
  client(): Promise<Client>;
  close(): Promise<void>;
};

let seq = 0;
export const actionId = () => `act_${String(++seq).padStart(10, "0")}`;

export async function startHarness(
  env: Record<string, string> = {}
): Promise<Harness> {
  const clock = new FakeClock();
  const http: HttpServer = createServer();
  const party = createParty({
    config: readConfig({ KARAOKE_DB: ":memory:", YTDLP_PATH: "", ...env }),
    httpServer: http,
    clock,
  });
  await new Promise<void>(resolve => http.listen(0, resolve));
  const url = `http://localhost:${(http.address() as AddressInfo).port}`;
  const clients: Socket[] = [];
  /** Every snapshot any client received that broke a contract invariant. */
  const violations: string[] = [];

  async function client(): Promise<Client> {
    const socket = connect(url, { transports: ["websocket"], forceNew: true });
    clients.push(socket);
    const snapshots: RoomSnapshot[] = [];
    const errors: unknown[] = [];
    // Every pushed snapshot must satisfy the contract: its shape, and the
    // invariants that tie its parts together (checked again in close()).
    socket.on("room-snapshot", s => {
      const snapshot = RoomSnapshotSchema.parse(s);
      for (const v of snapshotViolations(snapshot)) {
        violations.push(`v${snapshot.version} ${snapshot.phase.phase}: ${v}`);
      }
      snapshots.push(snapshot);
    });
    socket.on("error", e => errors.push(e));
    await new Promise<void>(resolve => socket.on("connect", () => resolve()));
    const waitFor = async (predicate: (s: RoomSnapshot) => boolean) => {
      for (let i = 0; i < 200; i++) {
        const hit = [...snapshots].reverse().find(predicate);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 5));
      }
      throw new Error("snapshot never arrived");
    };
    return {
      socket,
      snapshots,
      errors,
      call: (event, payload) =>
        payload === undefined
          ? socket.emitWithAck(event)
          : socket.emitWithAck(event, payload),
      latest: () => snapshots[snapshots.length - 1],
      waitFor,
    };
  }

  return {
    party,
    clock,
    url,
    client,
    async close() {
      for (const s of clients) s.close();
      await party.close();
      await new Promise(r => http.close(r));
      if (violations.length > 0) {
        throw new Error(
          `Snapshot invariants broken:\n${violations.join("\n")}`
        );
      }
    },
  };
}
