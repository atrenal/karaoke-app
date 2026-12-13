// Persistence check for a party server across a restart (CI runs it against the
// Docker image on a named volume).
//   node scripts/smoke-restart.mjs before <state.json>   join, set the PIN, queue a song
//   (restart the server on the same database)
//   node scripts/smoke-restart.mjs after <state.json>    same room code, PIN, guest, queue
// BASE_URL defaults to http://localhost:3000. Needs a fresh database.
import { readFileSync, writeFileSync } from "node:fs";
import { io } from "socket.io-client";
import { CONTRACT_VERSION } from "@karaoke/shared";
import { MOCK_TRACKS } from "../packages/server/src/catalog/mock.ts";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PIN = "246810";
const TIMEOUT_MS = 15_000;
const [mode, statePath] = process.argv.slice(2);
const base = { contractVersion: CONTRACT_VERSION };
// The longest song, so it is still queued when the server comes back.
const track = MOCK_TRACKS.reduce((a, b) =>
  b.durationSec > a.durationSec ? b : a
);

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function connect() {
  const socket = io(BASE, { transports: ["websocket"], forceNew: true });
  return {
    socket,
    async call(event, payload) {
      const reply = await socket
        .timeout(TIMEOUT_MS)
        .emitWithAck(event, payload);
      if (!reply.ok) fail(`${event}: ${reply.code} ${reply.message}`);
      return reply.data;
    },
  };
}

const queued = snapshot =>
  [
    snapshot.currentItem,
    ...(snapshot.queue.scope === "full"
      ? snapshot.queue.items
      : snapshot.queue.upcoming),
  ].filter(Boolean);

async function before() {
  const tv = connect();
  const { hostToken } = await tv.call("set-pin", { pin: PIN });
  await tv.call("join", { ...base, screen: "tv", hostToken });
  const { roomCode } = await tv.call("resync", {});
  const phone = connect();
  const joined = await phone.call("join", {
    ...base,
    screen: "phone",
    roomCode,
    name: "Restart",
  });
  await phone.call("add-song", {
    actionId: `restart_${Date.now()}`,
    trackId: track.id,
  });
  writeFileSync(
    statePath,
    JSON.stringify({
      roomCode,
      guestId: joined.guestId,
      guestToken: joined.guestToken,
    })
  );
  console.log(`✓ room ${roomCode}: PIN set, "${track.title}" queued`);
  for (const c of [tv, phone]) c.socket.close();
}

async function after() {
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const tv = connect();
  await tv.call("join", { ...base, screen: "tv", roomCode: state.roomCode });
  const snapshot = await tv.call("resync", {});
  if (snapshot.roomCode !== state.roomCode) {
    fail(`room code changed: ${state.roomCode} → ${snapshot.roomCode}`);
  }
  if (!snapshot.rules.pinSet) fail("the host PIN was lost");
  const songs = queued(snapshot);
  if (
    !songs.some(i => i.track.id === track.id && i.guestId === state.guestId)
  ) {
    fail(
      `the queued song was lost: ${JSON.stringify(songs.map(i => i.track.id))}`
    );
  }
  const { hostToken } = await tv.call("host-unlock", { pin: PIN });
  if (!hostToken) fail("the PIN no longer unlocks host rights");
  const phone = connect();
  const back = await phone.call("join", {
    ...base,
    screen: "phone",
    roomCode: state.roomCode,
    guestToken: state.guestToken,
  });
  if (back.guestId !== state.guestId) fail("the guest token no longer resumes");
  console.log(
    `✓ room ${state.roomCode}, PIN, guest and queue survived the restart`
  );
  for (const c of [tv, phone]) c.socket.close();
}

if (!statePath || (mode !== "before" && mode !== "after")) {
  fail("usage: node scripts/smoke-restart.mjs before|after <state.json>");
}
await (mode === "before" ? before() : after()).catch(error =>
  fail(error.message)
);
