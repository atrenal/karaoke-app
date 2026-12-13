import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { RoomSnapshotSchema, type RoomSnapshot } from "@karaoke/shared";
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
    config: readConfig({ KARAOKE_DB: ":memory:", ...env }),
    httpServer: http,
    clock,
  });
  await new Promise<void>(resolve => http.listen(0, resolve));
  const url = `http://localhost:${(http.address() as AddressInfo).port}`;
  const clients: Socket[] = [];

  async function client(): Promise<Client> {
    const socket = connect(url, { transports: ["websocket"], forceNew: true });
    clients.push(socket);
    const snapshots: RoomSnapshot[] = [];
    const errors: unknown[] = [];
    // Every pushed snapshot must satisfy the contract.
    socket.on("room-snapshot", s =>
      snapshots.push(RoomSnapshotSchema.parse(s))
    );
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
    client,
    async close() {
      for (const s of clients) s.close();
      await party.close();
      await new Promise(r => http.close(r));
    },
  };
}
