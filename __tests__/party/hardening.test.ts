// @vitest-environment node
// Review hardening for PR 2a: atomic writes, scoresVersion on every history row,
// lastScore across restarts, a damaged database that still boots, and sockets
// from other sites refused.
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { io as connect } from "socket.io-client";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { createParty } from "../../packages/server/src/app.ts";
import { HostAuth } from "../../packages/server/src/auth/host-auth.ts";
import { readConfig } from "../../packages/server/src/config.ts";
import { sameOrigin } from "../../packages/server/src/net/origin.ts";
import { addSong } from "../../packages/server/src/room/queue-commands.ts";
import {
  hostSkip,
  playback,
  playbackReport,
} from "../../packages/server/src/room/playback.ts";
import { openDb, type Db } from "../../packages/server/src/store/db.ts";
import { loadRoom } from "../../packages/server/src/store/repo.ts";
import { guest, makeRoom, SHORT } from "./helpers.ts";
import { actionId, startHarness, type Harness } from "./socket-harness.ts";

const count = (db: Db, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

const meta = (db: Db, key: string) =>
  (
    db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
      | { value: string }
      | undefined
  )?.value;

describe("scoresVersion and lastScore", () => {
  it("bumps scoresVersion for host skips too, and persists it", () => {
    const { room, db } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    hostSkip(room);
    expect(room.state.scoresVersion).toBe(1);
    expect(meta(db, "scores_version")).toBe("1");
    expect(count(db, "history")).toBe(1);
  });

  it("bumps it when a stopped room drops its front song", () => {
    const { room, db } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    playback(room, { action: "stop" });
    expect(room.state.phase.phase).toBe("stopped");
    hostSkip(room);
    expect(room.state.scoresVersion).toBe(1);
    expect(meta(db, "scores_version")).toBe("1");
  });

  it("keeps the last score across a restart", () => {
    const { room, db, clock } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    clock.advance(15_000 + SHORT.durationSec * 1000);
    expect(room.state.phase.phase).toBe("score");
    const before = room.state.lastScore;
    expect(before).not.toBeNull();
    room.dispose();
    const { room: again } = makeRoom({ db });
    expect(again.state.lastScore).toEqual(before);
    expect(again.state.scoresVersion).toBe(1);
  });
});

describe("atomic writes", () => {
  it("rolls back the history row, queue and scoresVersion together", () => {
    const { room, db } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    room.deps.store.appendHistory = () => {
      throw new Error("disk full");
    };
    expect(() => hostSkip(room)).toThrow("disk full");
    expect(count(db, "history")).toBe(0);
    expect(count(db, "queue_items")).toBe(1);
    expect(meta(db, "scores_version") ?? "0").toBe("0");
  });

  it("rolls back a PIN change when the new token can't be written", async () => {
    const db = openDb(":memory:");
    const auth = new HostAuth(db, null);
    const first = await auth.setPin("1234", undefined, "a", 0);
    if (!first.ok) throw new Error(first.message);
    const oldHash = meta(db, "pin_hash");
    (auth as unknown as { issue: () => never }).issue = () => {
      throw new Error("disk full");
    };
    await expect(auth.setPin("5678", "1234", "a", 0)).rejects.toThrow(
      "disk full"
    );
    expect(meta(db, "pin_hash")).toBe(oldHash);
    expect(auth.isHost(first.data.hostToken, 0)).toBe(true);
  });

  describe("through the gateway", () => {
    let h: Harness;
    afterEach(async () => {
      await h.close();
    });

    it("commits a command and its idempotency record together", async () => {
      h = await startHarness();
      const { db, gateway } = h.party;
      const c = await h.client();
      await c.call("join", {
        contractVersion: CONTRACT_VERSION,
        roomCode: h.party.room.state.roomCode,
        screen: "phone",
        name: "Alice",
      });
      const cache = (gateway as unknown as { actions: { set: () => void } })
        .actions;
      cache.set = () => {
        throw new Error("disk full");
      };
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const reply = await c.call("add-song", {
        actionId: actionId(),
        trackId: SHORT.id,
      });
      expect(reply).toMatchObject({ ok: false, code: "INTERNAL" });
      expect(count(db, "queue_items")).toBe(0);
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });
  });
});

describe("a damaged database", () => {
  function damaged() {
    const { room, db } = makeRoom();
    const alice = guest(room, "Alice");
    addSong(room, alice, SHORT.id);
    addSong(room, alice, SHORT.id);
    room.dispose();
    db.exec("PRAGMA foreign_keys = OFF");
    const rows = db.prepare("SELECT * FROM queue_items ORDER BY pos").all();
    const [first, second] = rows as Record<string, unknown>[];
    const insert = db.prepare(
      `INSERT INTO queue_items (id, pos, track, guest_id, singer, added_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    // Broken JSON, an unknown guest, and a second song on stage.
    db.prepare("UPDATE queue_items SET track = '{oops' WHERE id = ?").run(
      second.id as string
    );
    insert.run(
      "q_orphan000000",
      5,
      first.track as string,
      "g_nobody000000",
      first.singer as string,
      first.added_at as number,
      "pending"
    );
    insert.run(
      "q_onstage00000",
      6,
      first.track as string,
      alice,
      first.singer as string,
      first.added_at as number,
      "on-stage"
    );
    db.prepare("UPDATE queue_items SET status = 'on-stage' WHERE id = ?").run(
      first.id as string
    );
    // A guest row that fails validation, and meta that isn't numbers.
    db.prepare(
      `INSERT INTO guests (id, token_hash, name, avatar, color, joined_at, last_seen_at)
       VALUES ('not-an-id', 'x', 'Bad', '?', 'red', 1, 1)`
    ).run();
    const setMeta = db.prepare(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    );
    setMeta.run("volume", "abc");
    setMeta.run("scores_version", "-3");
    setMeta.run("room_code", "lowercase!");
    setMeta.run("last_score", "{not json");
    db.exec("PRAGMA foreign_keys = ON");
    return { db, alice, keptId: first.id as string };
  }

  it("boots, drops the bad rows with a warning, and clamps meta", () => {
    const { db, alice, keptId } = damaged();
    const warnings: string[] = [];
    const loaded = loadRoom(db, m => warnings.push(m));
    expect(loaded.guests.map(g => g.id)).toEqual([alice]);
    expect(loaded.queue.map(i => i.id)).toEqual([keptId, "q_onstage00000"]);
    expect(loaded.meta).toMatchObject({
      roomCode: null,
      volume: 1,
      scoresVersion: 0,
      lastScore: null,
    });
    expect(warnings).toEqual([
      "ignored 1 damaged guest row(s)",
      "dropped 2 damaged queue row(s)",
    ]);
  });

  it("starts a room from it, stopped, with nothing on stage", () => {
    const { db } = damaged();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { room } = makeRoom({ db });
    warn.mockRestore();
    expect(room.state.roomCode).toMatch(/^[A-HJ-NP-Z]{4}$/);
    expect(room.state.phase.phase).toBe("stopped");
    expect(room.state.queue.map(i => i.status)).toEqual(["pending", "pending"]);
    expect(room.state.phase.volume).toBe(1);
    // The first save rewrote the table without the damaged rows.
    expect(count(db, "queue_items")).toBe(2);
    expect(meta(db, "room_code")).toBe(room.state.roomCode);
    // And the room still plays.
    playback(room, { action: "play" });
    expect(room.state.phase.phase).toBe("bumper");
  });

  it("clamps an out-of-range volume", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO meta (key, value) VALUES ('volume', '7')").run();
    expect(loadRoom(db).meta.volume).toBe(1);
    db.prepare("UPDATE meta SET value = '-2' WHERE key = 'volume'").run();
    expect(loadRoom(db).meta.volume).toBe(0);
  });
});

describe("same-origin sockets", () => {
  const req = (headers: Record<string, string>) =>
    ({ headers }) as unknown as IncomingMessage;

  it("lets same-site browsers and non-browser clients in", () => {
    expect(sameOrigin(req({ host: "party.local:3000" }))).toBe(true);
    expect(
      sameOrigin(
        req({ host: "party.local:3000", origin: "http://party.local:3000" })
      )
    ).toBe(true);
    expect(
      sameOrigin(
        req({
          host: "127.0.0.1:3000",
          "x-forwarded-host": "karaoke.example.com",
          origin: "https://karaoke.example.com",
        })
      )
    ).toBe(true);
  });

  it("refuses other sites and junk origins", () => {
    expect(
      sameOrigin(req({ host: "party.local:3000", origin: "https://evil.test" }))
    ).toBe(false);
    expect(
      sameOrigin(
        req({ host: "party.local:3000", origin: "http://party.local:3001" })
      )
    ).toBe(false);
    expect(sameOrigin(req({ host: "party.local", origin: "null" }))).toBe(
      false
    );
  });

  it("refuses a cross-site socket at the handshake", async () => {
    const http = createServer();
    const party = createParty({
      config: readConfig({ KARAOKE_DB: ":memory:", YTDLP_PATH: "" }),
      httpServer: http,
    });
    await new Promise<void>(resolve => http.listen(0, resolve));
    const port = (http.address() as AddressInfo).port;
    const attempt = (origin: string) =>
      new Promise<string>(resolve => {
        const socket = connect(`http://localhost:${port}`, {
          transports: ["websocket"],
          forceNew: true,
          reconnection: false,
          extraHeaders: { origin },
        });
        socket.on("connect", () => {
          socket.close();
          resolve("connected");
        });
        socket.on("connect_error", () => {
          socket.close();
          resolve("refused");
        });
      });
    expect(await attempt("https://evil.test")).toBe("refused");
    expect(await attempt(`http://localhost:${port}`)).toBe("connected");
    await party.close();
    await new Promise(resolve => http.close(resolve));
  });
});
