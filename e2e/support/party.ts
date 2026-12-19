// Node-side helpers for the acceptance tests: a host socket that empties the room
// before each scenario, and the room code phones join with. Every scenario shares
// the one room the server runs, so the suite runs on a single worker.
import { io, type Socket } from "socket.io-client";

export const PORT = Number(process.env.E2E_PORT ?? 3100);
export const BASE_URL = `http://localhost:${PORT}`;
/** The host PIN the first scenario sets on the fresh e2e database. */
export const HOST_PIN = "246810";

type Ack = { ok: boolean; code?: string; message?: string; data?: any };
type Snapshot = {
  roomCode: string;
  phase: { phase: string };
  currentItem: unknown;
  queue: { scope: "full"; items: { id: string }[] };
  rules: { pinSet: boolean };
};

let seq = 0;
const actionId = () => `e2e_${Date.now()}_${++seq}`;

async function contractVersion(): Promise<number> {
  const res = await fetch(`${BASE_URL}/api/config`);
  return ((await res.json()) as { contractVersion: number }).contractVersion;
}

async function open(): Promise<Socket> {
  const socket = io(BASE_URL, { transports: ["websocket"], forceNew: true });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  return socket;
}

function caller(socket: Socket) {
  return async (event: string, payload: object = {}): Promise<Ack> =>
    socket.timeout(10_000).emitWithAck(event, payload);
}

function must(reply: Ack, what: string): any {
  if (!reply.ok) throw new Error(`${what}: ${reply.code} ${reply.message}`);
  return reply.data;
}

export type HostSession = {
  snapshot(): Promise<Snapshot>;
  act(event: string, payload?: object): Promise<Ack>;
  close(): void;
};

/**
 * A host on its own socket, unlocked with HOST_PIN (set on first use). It unlocks
 * before joining, so it needs no room code: the host token stands in for it.
 */
export async function openHost(): Promise<HostSession> {
  const version = await contractVersion();
  const socket = await open();
  const call = caller(socket);
  let unlock = await call("host-unlock", { pin: HOST_PIN });
  if (!unlock.ok && unlock.code === "PIN_NOT_SET") {
    unlock = await call("set-pin", { pin: HOST_PIN });
  }
  const { hostToken } = must(unlock, "host unlock");
  must(
    await call("join", {
      contractVersion: version,
      screen: "admin",
      hostToken,
    }),
    "host join"
  );
  return {
    snapshot: async () => must(await call("resync"), "resync"),
    act: (event, payload = {}) =>
      call(event, { ...payload, actionId: actionId() }),
    close: () => socket.close(),
  };
}

/** A stopped room with an empty queue can't be skipped out of: queue one, then skip it. */
async function unstick(host: HostSession, roomCode: string): Promise<void> {
  const version = await contractVersion();
  const socket = await open();
  const call = caller(socket);
  try {
    must(
      await call("join", {
        contractVersion: version,
        screen: "phone",
        roomCode,
        name: "Reset",
      }),
      "reset guest join"
    );
    const search = await fetch(`${BASE_URL}/api/catalog/search?q=&limit=1`);
    const [track] = ((await search.json()) as { tracks: { id: string }[] })
      .tracks;
    must(
      await call("add-song", { actionId: actionId(), trackId: track.id }),
      "reset add"
    );
  } finally {
    socket.close();
  }
  await host.act("skip");
}

/**
 * Back to an empty lobby at full volume: stop, then drop every song.
 * Returns the room code.
 */
export async function resetRoom(): Promise<string> {
  const host = await openHost();
  try {
    // Approval off first: any waiting requests join the queue and are skipped below.
    await host.act("set-approval", { required: false });
    await host.act("set-soundboard", { enabled: false });
    await host.act("set-queue-locked", { locked: false });
    await host.act("announce", { text: "" });
    await host.act("playback", { action: "stop" });
    for (let i = 0; i < 100; i++) {
      const s = await host.snapshot();
      const empty = s.queue.items.length === 0 && !s.currentItem;
      if (s.phase.phase === "lobby" && empty) break;
      if (s.phase.phase === "stopped" && empty) await unstick(host, s.roomCode);
      else await host.act("skip");
    }
    await host.act("playback", { action: "volume", volume: 1 });
    await host.act("playback", { action: "mute", muted: false });
    await host.act("set-durations", { bumperMs: null, scoreMs: null });
    const s = await host.snapshot();
    if (s.phase.phase !== "lobby") {
      throw new Error(`room did not reset (phase ${s.phase.phase})`);
    }
    return s.roomCode;
  } finally {
    host.close();
  }
}
