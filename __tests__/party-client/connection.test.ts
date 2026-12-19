// @vitest-environment node
// PartyConnection against the real party server, then the edges a fake socket
// reaches more easily (timeouts, contract mismatch, stale snapshots).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { io as connect, type Socket } from "socket.io-client";
import { CLIENT_EVENTS, ERROR_CODES, type Screen } from "@karaoke/shared";
import {
  OUT_OF_SYNC,
  PartyConnection,
  type PartyEnv,
  type PartySocket,
  type PartyState,
} from "@/party/connection";
import {
  createPartyStore,
  memoryStorage,
  type PartyStore,
} from "@/party/storage";
import { PendingIntents } from "@/party/pending-intents";
import { hostSkip, sendPlayback, unlockHost } from "@/party/host";
import { startHarness, type Harness } from "../party/socket-harness";
import { snapshot } from "./fixtures";
import { endParty } from "../../packages/server/src/room/party-commands.ts";

function testEnv(over: Partial<PartyEnv> = {}): PartyEnv {
  return {
    now: () => Date.now(),
    every: () => () => {},
    serverContract: async () => 1,
    reload: vi.fn(),
    ...over,
  };
}

function newStore(roomCode?: string): PartyStore {
  const store = createPartyStore(memoryStorage(), memoryStorage());
  if (roomCode) store.roomCode.set(roomCode);
  return store;
}

/** TV and admin screens open with their `?room=` link; phones start empty. */
const storeFor = (screen: Screen, roomCode: string) =>
  newStore(screen === "phone" ? undefined : roomCode);

async function until(
  connection: PartyConnection,
  predicate: (state: PartyState) => boolean
): Promise<PartyState> {
  for (let i = 0; i < 400; i++) {
    const state = connection.getState();
    if (predicate(state)) return state;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error(
    `state never matched: ${JSON.stringify(connection.getState())}`
  );
}

describe("PartyConnection on the party server", () => {
  let h: Harness;
  const sockets: Socket[] = [];
  const connections: PartyConnection[] = [];

  beforeEach(async () => {
    vi.unstubAllGlobals();
    h = await startHarness();
  });

  afterEach(async () => {
    for (const c of connections.splice(0)) c.stop();
    for (const s of sockets.splice(0)) s.close();
    await h.close();
  });

  function open(
    screen: Screen,
    store = storeFor(screen, h.party.room.state.roomCode),
    env = testEnv()
  ) {
    const socket = connect(h.url, {
      transports: ["websocket"],
      forceNew: true,
    });
    sockets.push(socket);
    const connection = new PartyConnection(socket, screen, store, env);
    connections.push(connection);
    connection.start();
    return { connection, store, socket };
  }

  async function roomCode(): Promise<string> {
    const { connection } = open("tv");
    const state = await until(connection, s => s.snapshot !== null);
    return state.snapshot!.roomCode;
  }

  it("joins a TV, takes the resync baseline and estimates the clock", async () => {
    const { connection } = open("tv");
    const state = await until(
      connection,
      s => s.status === "joined" && s.snapshot !== null && s.offsetMs !== 0
    );
    expect(state.connected).toBe(true);
    expect(state.snapshot!.you.screen).toBe("tv");
    // The harness runs a fake server clock; the estimate should land near it.
    expect(Math.abs(connection.serverNow() - h.clock.now())).toBeLessThan(1000);
  });

  it("keeps a phone on the join form until it has a name and room", async () => {
    const { connection } = open("phone");
    await until(connection, s => s.status === "needs-setup");
    expect(connection.storedRoomCode()).toBeNull();
  });

  it("registers a phone, stores its token and resumes as the same guest", async () => {
    const code = await roomCode();
    const first = open("phone");
    await until(first.connection, s => s.status === "needs-setup");
    first.connection.register("Alice", code.toLowerCase(), "🎸");
    const joined = await until(first.connection, s => s.snapshot !== null);
    const guestId = joined.snapshot!.you.guestId;
    expect(guestId).toMatch(/^g_/);
    expect(first.store.guestToken.get()).toBeTruthy();
    expect(first.store.roomCode.get()).toBe(code);
    // The party's first guest, with no PIN set, is its host (#107).
    expect(joined.snapshot!.you.isHost).toBe(true);
    expect(first.store.hostToken.get()).toBeTruthy();
    expect(
      joined.snapshot!.guests.find(g => g.id === guestId)?.avatarEmoji
    ).toBe("🎸");

    const again = open("phone", first.store);
    const resumed = await until(again.connection, s => s.snapshot !== null);
    expect(resumed.snapshot!.you.guestId).toBe(guestId);
    expect(resumed.snapshot!.you.isHost).toBe(true);
  });

  it("shows a phone the party's over and forgets its guest", async () => {
    const code = await roomCode();
    const { connection, store } = open("phone");
    await until(connection, s => s.status === "needs-setup");
    connection.register("Alice", code);
    await until(connection, s => s.snapshot !== null);
    endParty(h.party.room, false);
    h.party.gateway.deps.partyEnded();
    const ended = await until(connection, s => s.status === "ended");
    expect(ended.snapshot).toBeNull();
    expect(store.guestToken.get()).toBeNull();
    connection.startOver();
    expect(connection.getState().status).toBe("needs-setup");
  });

  it("shows a TV the host removed as removed, and rejoins it on request", async () => {
    const { connection } = open("tv");
    await until(connection, s => s.snapshot !== null);
    const [tv] = h.party.room.tv.list("nobody");
    const clientId = h.party.room.tv.clientOf(tv.id)!;
    h.party.gateway.deps.screens.unjoin([clientId]);
    const removed = await until(connection, s => s.status === "removed");
    expect(removed.snapshot).toBeNull();
    connection.rejoin();
    await until(connection, s => s.status === "joined" && s.snapshot !== null);
  });

  it("makes a removed phone forget its guest", async () => {
    const code = await roomCode();
    const { connection, store } = open("phone");
    connection.register("Alice", code);
    const joined = await until(connection, s => s.snapshot !== null);
    const guestId = joined.snapshot!.you.guestId;
    const phones = h.party.gateway.deps.screens.find(
      c => c.guestId === guestId
    );
    h.party.gateway.deps.screens.unjoin(phones.map(c => c.clientId));
    await until(connection, s => s.status === "removed");
    expect(store.guestToken.get()).toBeNull();
  });

  it("passes identify-tv on to whoever listens", async () => {
    const { connection } = open("tv");
    await until(connection, s => s.snapshot !== null);
    const seen = new Promise(resolve => connection.identify.subscribe(resolve));
    const [tv] = h.party.room.tv.list("nobody");
    const clientId = h.party.room.tv.clientOf(tv.id)!;
    h.party.gateway.deps.screens.sendTo(clientId, "identify", { number: 1 });
    expect(await seen).toEqual({ number: 1 });
  });

  it("sends a phone back to the form and forgets a wrong room code", async () => {
    await roomCode();
    const { connection, store } = open("phone");
    await until(connection, s => s.status === "needs-setup");
    connection.register("Alice", "ZZZZ");
    const state = await until(connection, s => s.setupError !== null);
    expect(state.status).toBe("needs-setup");
    expect(store.roomCode.get()).toBeNull();
  });

  it("forgets a guest token the server doesn't know", async () => {
    const code = await roomCode();
    const store = newStore();
    store.roomCode.set(code);
    store.guestToken.set("x".repeat(40));
    const { connection } = open("phone", store);
    const state = await until(connection, s => s.setupError !== null);
    expect(state.status).toBe("needs-setup");
    expect(store.guestToken.get()).toBeNull();
    expect(store.roomCode.get()).toBe(code);
  });

  it("sets the first PIN, becomes host and runs host commands", async () => {
    const { connection, store } = open("admin");
    await until(connection, s => s.snapshot !== null);
    expect(connection.getState().snapshot!.you.isHost).toBe(false);

    const reply = await unlockHost(connection, "2468", false);
    expect(reply.ok).toBe(true);
    await until(connection, s => s.snapshot?.you.isHost === true);
    expect(store.hostToken.get()).toBeTruthy();

    expect(await sendPlayback(connection, { action: "pause" })).toMatchObject({
      ok: false,
      code: ERROR_CODES.INVALID_PHASE,
    });
    expect((await hostSkip(connection)).ok).toBe(false);

    const wrong = await unlockHost(connection, "1111", true);
    expect(wrong).toMatchObject({ ok: false, code: ERROR_CODES.BAD_PIN });
  });

  it("forgets a host token that no longer grants host rights", async () => {
    const store = newStore(h.party.room.state.roomCode);
    store.hostToken.set("y".repeat(40));
    const { connection } = open("admin", store);
    await until(connection, s => s.snapshot !== null);
    expect(store.hostToken.get()).toBeNull();
  });

  it("shows the TV's setup form without a room code, then joins with one", async () => {
    const store = newStore();
    const { connection } = open("tv", store);
    await until(connection, s => s.status === "needs-setup");
    connection.enterRoomCode(
      "ZZZZ" === h.party.room.state.roomCode ? "YYYY" : "ZZZZ"
    );
    const refused = await until(connection, s => s.setupError !== null);
    expect(refused.status).toBe("needs-setup");
    expect(store.roomCode.get()).toBeNull();
    connection.enterRoomCode(h.party.room.state.roomCode);
    const joined = await until(connection, s => s.snapshot !== null);
    expect(joined.snapshot!.you.screen).toBe("tv");
    expect(store.roomCode.get()).toBe(h.party.room.state.roomCode);
  });

  it("unlocks an admin screen with the PIN before it knows the room code", async () => {
    const store = newStore();
    const { connection } = open("admin", store);
    await until(connection, s => s.status === "needs-setup");
    const reply = await unlockHost(connection, "2468", true);
    expect(reply).toMatchObject({ ok: false, code: ERROR_CODES.PIN_NOT_SET });
    expect((await unlockHost(connection, "2468", false)).ok).toBe(true);
    const joined = await until(
      connection,
      s => s.snapshot?.you.isHost === true
    );
    expect(joined.snapshot!.you.screen).toBe("admin");
    // It learns the code from its snapshot, so it can rejoin without the token.
    expect(store.roomCode.get()).toBe(h.party.room.state.roomCode);
  });

  it("forgets a lapsed host token when it was the screen's only way in", async () => {
    const store = newStore();
    store.hostToken.set("y".repeat(40));
    const { connection } = open("tv", store);
    const state = await until(connection, s => s.setupError !== null);
    expect(state.status).toBe("needs-setup");
    expect(store.hostToken.get()).toBeNull();
  });

  it("adds a song with a fresh action id", async () => {
    const code = await roomCode();
    const { connection } = open("phone");
    await until(connection, s => s.status === "needs-setup");
    connection.register("Bob", code);
    await until(connection, s => s.snapshot !== null);
    const [first] = h.party.catalog.search("", 1);
    const reply = await connection.act<{ position: number }>(
      CLIENT_EVENTS.addSong,
      { trackId: first.id }
    );
    expect(reply).toMatchObject({ ok: true });
    await until(
      connection,
      s => s.snapshot?.currentItem?.track.id === first.id
    );
  });

  it("returns to connecting when the socket drops", async () => {
    const { connection, socket } = open("tv");
    await until(connection, s => s.status === "joined");
    socket.disconnect();
    await until(connection, s => s.status === "connecting" && !s.connected);
  });
});

// ---- Fake socket edges ----

type Responder = (event: string, payload: unknown) => unknown;
const TIMEOUT = Symbol("timeout");

class FakeSocket implements PartySocket {
  connected = true;
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  sent: { event: string; payload: unknown }[] = [];
  emitted: { event: string; payload: unknown }[] = [];
  constructor(public respond: Responder) {}

  emit(event: string, payload: unknown) {
    this.emitted.push({ event, payload });
  }

  on(event: string, fn: (...args: unknown[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  }
  off(event: string, fn: (...args: unknown[]) => void) {
    this.listeners.get(event)?.delete(fn);
  }
  fire(event: string, ...args: unknown[]) {
    for (const fn of this.listeners.get(event) ?? []) fn(...args);
  }
  count(event: string) {
    return this.listeners.get(event)?.size ?? 0;
  }
  timeout() {
    return {
      emit: (
        event: string,
        payload: unknown,
        cb: (error: Error | null, reply: unknown) => void
      ) => {
        this.sent.push({ event, payload });
        // A responder may return a promise to hold its reply back.
        void Promise.resolve(this.respond(event, payload)).then(reply =>
          reply === TIMEOUT
            ? cb(new Error("timeout"), undefined)
            : cb(null, reply)
        );
      },
    };
  }
}

const ok = (data: unknown) => ({ ok: true, data });

function happy(over: Record<string, unknown> = {}): Responder {
  return event => {
    if (event in over) return over[event];
    if (event === CLIENT_EVENTS.join)
      return ok({ guestToken: null, isHost: false });
    if (event === CLIENT_EVENTS.resync) return ok(snapshot({ version: 5 }));
    if (event === CLIENT_EVENTS.timeSync)
      return ok({ serverNow: 2_000, clientSentAt: 0 });
    return ok(null);
  };
}

function fake(
  respond: Responder,
  screen: Screen = "tv",
  store = storeFor(screen, "ABCD"),
  env = testEnv()
) {
  const socket = new FakeSocket(respond);
  const connection = new PartyConnection(socket, screen, store, env);
  connection.start();
  return { socket, connection, store, env };
}

describe("PartyConnection edges", () => {
  it("turns a timeout or a malformed reply into a retryable error", async () => {
    const { connection } = fake(event =>
      event === "skip"
        ? TIMEOUT
        : event === "vote-skip"
          ? "nope"
          : happy()(event, {})
    );
    for (const event of [CLIENT_EVENTS.skip, CLIENT_EVENTS.voteSkip] as const) {
      expect(await connection.act(event)).toMatchObject({
        ok: false,
        code: ERROR_CODES.INTERNAL,
      });
    }
  });

  it("reloads once per server contract, then shows the outdated screen", async () => {
    const mismatch = {
      ok: false,
      code: ERROR_CODES.CONTRACT_MISMATCH,
      message: "x",
    };
    const store = newStore("ABCD");
    const env = testEnv({ serverContract: async () => 3 });
    fake(happy({ join: mismatch }), "tv", store, env);
    await vi.waitFor(() => expect(env.reload).toHaveBeenCalledTimes(1));
    expect(store.reloadedFor.get()).toBe("3");

    const second = fake(happy({ join: mismatch }), "tv", store, env);
    await until(second.connection, s => s.status === "outdated");
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it("records an unknown server contract as 'unknown'", async () => {
    const mismatch = {
      ok: false,
      code: ERROR_CODES.CONTRACT_MISMATCH,
      message: "x",
    };
    const { store, env } = fake(
      happy({ join: mismatch }),
      "tv",
      newStore("ABCD"),
      testEnv({ serverContract: async () => null })
    );
    await vi.waitFor(() => expect(env.reload).toHaveBeenCalled());
    expect(store.reloadedFor.get()).toBe("unknown");
  });

  it("shows other join failures on TV and admin as a notice", async () => {
    const refused = {
      ok: false,
      code: ERROR_CODES.RATE_LIMITED,
      message: "Slow down",
    };
    const { connection } = fake(happy({ join: refused }), "admin");
    const state = await until(connection, s => s.notice !== null);
    expect(state).toMatchObject({ status: "connecting", notice: "Slow down" });
    connection.dismissNotice();
    expect(connection.getState().notice).toBeNull();
  });

  it("ignores invalid and stale snapshots but takes newer ones", async () => {
    const { socket, connection } = fake(happy());
    await until(connection, s => s.snapshot?.version === 5);
    socket.fire("room-snapshot", { version: 99 });
    // A snapshot that doesn't parse asks for a fresh baseline.
    await vi.waitFor(() =>
      expect(socket.sent.filter(m => m.event === "resync")).toHaveLength(2)
    );
    socket.fire("room-snapshot", snapshot({ version: 4 }));
    expect(connection.getState().snapshot!.version).toBe(5);
    socket.fire("room-snapshot", snapshot({ version: 6 }));
    expect(connection.getState().snapshot!.version).toBe(6);
    // On the same connection, a resync ack that a newer push overtook is older.
    await connection.resync();
    expect(connection.getState().snapshot!.version).toBe(6);
    // After a reconnect, the resync is the new baseline even with a lower version.
    socket.fire("disconnect");
    socket.fire("connect");
    await until(
      connection,
      s => s.status === "joined" && s.snapshot?.version === 5
    );
  });

  it("keeps a failed resync from replacing the snapshot", async () => {
    const { connection } = fake(happy());
    await until(connection, s => s.snapshot !== null);
    const before = connection.getState().snapshot;
    const failing = fake(
      happy({
        resync: { ok: false, code: ERROR_CODES.NOT_JOINED, message: "no" },
      })
    );
    await until(failing.connection, s => s.status === "joined");
    await failing.connection.resync();
    expect(failing.connection.getState().snapshot).toBeNull();
    expect(failing.connection.getState().notice).toBe(OUT_OF_SYNC);
    expect(connection.getState().snapshot).toBe(before);
  });

  it("shows unacked server errors and ignores ones without a message", async () => {
    const { socket, connection } = fake(happy());
    socket.fire("error", { message: "Queue is full" });
    expect(connection.getState().notice).toBe("Queue is full");
    socket.fire("error", null);
    socket.fire("error", { code: 1 });
    expect(connection.getState().notice).toBe("Queue is full");
  });

  it("samples the clock on a timer and stops when the sync fails", async () => {
    let tick: (() => void) | null = null;
    let syncs = 0;
    const env = testEnv({
      every: (_ms, fn) => {
        tick = fn;
        return () => (tick = null);
      },
    });
    const { connection, socket } = fake(happy(), "tv", newStore("ABCD"), env);
    socket.respond = event => {
      if (event === "time-sync") {
        syncs++;
        return syncs > 5
          ? TIMEOUT
          : ok({ serverNow: Date.now() + 500, clientSentAt: 0 });
      }
      return happy()(event, {});
    };
    await until(connection, s => s.status === "joined");
    await vi.waitFor(() => expect(syncs).toBe(4));
    expect(Math.abs(connection.getState().offsetMs - 500)).toBeLessThan(100);
    tick!();
    await vi.waitFor(() => expect(syncs).toBe(5));
    tick!();
    await vi.waitFor(() => expect(syncs).toBe(6));
    socket.fire("disconnect");
    expect(tick).toBeNull();
  });

  it("joins when the socket connects later, and stop removes every listener", async () => {
    const socket = new FakeSocket(happy());
    socket.connected = false;
    const connection = new PartyConnection(
      socket,
      "tv",
      newStore("ABCD"),
      testEnv()
    );
    const seen: string[] = [];
    connection.subscribe(s => seen.push(s.status));
    connection.start();
    expect(socket.sent).toHaveLength(0);
    socket.connected = true;
    socket.fire("connect");
    await until(connection, s => s.status === "joined");
    expect(seen).toContain("joining");
    connection.stop();
    expect(socket.count("room-snapshot")).toBe(0);
    expect(socket.count("connect")).toBe(0);
  });

  it("sends the stored guest token, not the profile, once a phone has one", async () => {
    const store = newStore();
    store.roomCode.set("KRAZ");
    store.guestToken.set("t".repeat(40));
    const { socket } = fake(happy(), "phone", store);
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    expect(socket.sent[0].payload).toMatchObject({
      roomCode: "KRAZ",
      guestToken: "t".repeat(40),
      screen: "phone",
    });
    expect(socket.sent[0].payload).not.toHaveProperty("name");
  });

  it("stores the guest token a phone join returns and the room code it lands in", async () => {
    const store = newStore();
    const token = "n".repeat(40);
    const { connection, socket } = fake(
      happy({
        join: ok({ guestToken: token, isHost: false }),
        resync: ok(
          snapshot({ roomCode: "WXYZ", you: { screen: "phone", tvRole: null } })
        ),
      }),
      "phone",
      store
    );
    connection.register("Cleo", "KRAZ");
    await until(connection, s => s.snapshot !== null);
    expect(store.guestToken.get()).toBe(token);
    expect(store.roomCode.get()).toBe("WXYZ");
    expect(socket.sent[0].payload).toMatchObject({ name: "Cleo" });
  });

  it("keeps the form's input when a name is refused", async () => {
    const store = newStore();
    const refused = {
      ok: false,
      code: ERROR_CODES.INVALID_NAME,
      message: "Pick a name",
    };
    const { connection } = fake(happy({ join: refused }), "phone", store);
    connection.register("", "KRAZ");
    const state = await until(connection, s => s.setupError !== null);
    expect(state).toMatchObject({
      status: "needs-setup",
      setupError: "Pick a name",
    });
    expect(store.roomCode.get()).toBe("KRAZ");
  });
});

// ---- Review fixes: retries keep their actionId, joins can't race ----

function actionIds(socket: FakeSocket, event: string): unknown[] {
  return socket.sent
    .filter(m => m.event === event)
    .map(m => (m.payload as { actionId: string }).actionId);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
}

describe("PartyConnection retries and join races", () => {
  it("reuses the actionId until the server gives a final answer", async () => {
    const replies: unknown[] = [
      TIMEOUT,
      { ok: false, code: ERROR_CODES.RATE_LIMITED, message: "wait" },
      ok({ queueItemId: "q1" }),
      ok({ queueItemId: "q2" }),
    ];
    const { connection, socket } = fake((event, payload) =>
      event === CLIENT_EVENTS.addSong
        ? replies.shift()
        : happy()(event, payload)
    );
    await until(connection, s => s.status === "joined");
    const add = () =>
      connection.act(CLIENT_EVENTS.addSong, { trackId: "mock:a" });
    await add(); // no answer
    await add(); // retryable failure
    await add(); // final success
    await add(); // the same song again, later: a new action
    const ids = actionIds(socket, CLIENT_EVENTS.addSong);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
    expect(ids[3]).not.toBe(ids[0]);
  });

  it("gives a different intent its own actionId while one is pending", async () => {
    const { connection, socket } = fake((event, payload) =>
      event === CLIENT_EVENTS.addSong ? TIMEOUT : happy()(event, payload)
    );
    await until(connection, s => s.status === "joined");
    await connection.act(CLIENT_EVENTS.addSong, { trackId: "mock:a" });
    await connection.act(CLIENT_EVENTS.addSong, { trackId: "mock:b" });
    const [a, b] = actionIds(socket, CLIENT_EVENTS.addSong);
    expect(a).not.toBe(b);
  });

  it("lets a pending actionId lapse after the server's window", () => {
    let now = 0;
    const intents = new PendingIntents(() => now, 1_000);
    const first = intents.idFor("skip", {});
    expect(intents.idFor("skip", {}).actionId).toBe(first.actionId);
    now = 1_000;
    expect(intents.idFor("skip", {}).actionId).not.toBe(first.actionId);
    intents.settle(first.key, ok(null) as never);
    expect(intents.size).toBe(0);
  });

  it("drops a slow join's reply once a newer join has started", async () => {
    const slow = deferred<unknown>();
    let joins = 0;
    let syncs = 0;
    const env = testEnv({ every: () => (syncs++, () => {}) });
    const { connection } = fake(
      (event, payload) => {
        if (event !== CLIENT_EVENTS.join) return happy()(event, payload);
        return ++joins === 1 ? slow.promise : ok({ isHost: true });
      },
      "tv",
      newStore("ABCD"),
      env
    );
    await connection.becomeHost("h".repeat(40));
    await until(connection, s => s.status === "joined");
    slow.resolve({ ok: false, code: ERROR_CODES.RATE_LIMITED, message: "x" });
    await new Promise(r => setTimeout(r, 10));
    expect(connection.getState()).toMatchObject({
      status: "joined",
      notice: null,
    });
    expect(syncs).toBe(1);
  });

  it("drops a join reply that lands after a disconnect", async () => {
    const slow = deferred<unknown>();
    const { connection, socket } = fake((event, payload) =>
      event === CLIENT_EVENTS.join ? slow.promise : happy()(event, payload)
    );
    await until(connection, s => s.status === "joining");
    socket.fire("disconnect");
    slow.resolve(ok({ isHost: false }));
    await new Promise(r => setTimeout(r, 10));
    expect(connection.getState().status).toBe("connecting");
    expect(socket.sent.some(m => m.event === CLIENT_EVENTS.resync)).toBe(false);
  });

  it("retries a failed resync on the next sync and clears the notice", async () => {
    let tick: (() => void) | null = null;
    let resyncs = 0;
    const env = testEnv({
      every: (_ms, fn) => ((tick = fn), () => (tick = null)),
    });
    const { connection } = fake(
      (event, payload) =>
        event === CLIENT_EVENTS.resync && ++resyncs <= 3
          ? TIMEOUT
          : happy()(event, payload),
      "tv",
      newStore("ABCD"),
      env
    );
    await until(connection, s => s.notice === OUT_OF_SYNC);
    expect(resyncs).toBe(3);
    expect(connection.getState().snapshot).toBeNull();
    tick!();
    const state = await until(connection, s => s.snapshot !== null);
    expect(state.notice).toBeNull();
  });
});

describe("cheering on the connection", () => {
  it("emits cheer batches only once joined, and feeds ticks in order", async () => {
    const { socket, connection } = fake(happy());
    connection.cheer({ "🔥": 1 });
    await until(connection, s => s.status === "joined");
    connection.cheer({ "🔥": 2 });
    expect(socket.emitted).toEqual([
      { event: "cheer", payload: { counts: { "🔥": 2 } } },
    ]);
    const seqs: number[] = [];
    connection.ticks.subscribe(t => seqs.push(t.seq));
    const tick = (seq: number) => ({
      seq,
      queueItemId: null,
      bursts: [],
      meter: 0,
      applause: false,
      blasts: 0,
    });
    socket.fire("cheer-tick", tick(5));
    socket.fire("cheer-tick", tick(4));
    socket.fire("disconnect");
    socket.fire("cheer-tick", tick(1));
    expect(seqs).toEqual([5, 1]);
  });
});

describe("soundboard on the connection", () => {
  it("emits sounds only once joined, and feeds sound events in order", async () => {
    const { socket, connection } = fake(happy());
    connection.playSound("airhorn");
    await until(connection, s => s.status === "joined");
    connection.playSound("rimshot");
    expect(socket.emitted).toEqual([
      { event: "play-sound", payload: { sound: "rimshot" } },
    ]);
    const seqs: number[] = [];
    connection.sounds.subscribe(e => seqs.push(e.seq));
    const event = (seq: number) => ({
      seq,
      sound: "applause",
      guestId: "g_bob000001",
    });
    socket.fire("sound", event(2));
    socket.fire("sound", event(1));
    socket.fire("sound", { seq: 3, sound: "kazoo" });
    socket.fire("disconnect");
    socket.fire("sound", event(1));
    expect(seqs).toEqual([2, 1]);
  });
});

describe("shout-outs on the connection", () => {
  it("emits shout-outs only once joined, and feeds their events in order", async () => {
    const { socket, connection } = fake(happy());
    connection.shoutOut("legend");
    await until(connection, s => s.status === "joined");
    connection.shoutOut("encore");
    expect(socket.emitted).toEqual([
      { event: "shout-out", payload: { shout: "encore" } },
    ]);
    const seqs: number[] = [];
    connection.shoutOuts.subscribe(e => seqs.push(e.seq));
    const event = (seq: number) => ({
      seq,
      shout: "sing-it",
      guestId: "g_bob000001",
    });
    socket.fire("shout-out", event(2));
    socket.fire("shout-out", event(1));
    socket.fire("shout-out", { seq: 3, shout: "boo" });
    socket.fire("disconnect");
    socket.fire("shout-out", event(1));
    expect(seqs).toEqual([2, 1]);
  });
});
