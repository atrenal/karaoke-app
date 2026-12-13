// Smoke test for a running party server (npm start, or the Docker image):
// pages, /healthz, /api/config and catalog search respond; then a TV and a phone
// join, the phone queues a song, it reaches the stage, the host pauses and skips.
// The admin screen sets the first PIN before it joins, then joins with its host
// token alone and learns the room code from its snapshot, as /admin does without
// ?room=. The TV then joins with that code, as /tv?room= does.
// Usage: node scripts/smoke-party.mjs   (BASE_URL defaults to http://localhost:3000)
// Needs a fresh database: it sets the first host PIN.
import { io } from "socket.io-client";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
// Longer than the 15 s bumper, so waiting for the song to start has slack.
const TIMEOUT_MS = 30_000;
let seq = 0;
const actionId = () => `smoke_${Date.now()}_${++seq}`;

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

async function json(path) {
  const res = await fetch(BASE + path);
  if (!res.ok) fail(`${path} answered ${res.status}`);
  return res.json();
}

async function checkHttp() {
  for (const path of ["/", "/tv", "/admin", "/clear-cache"]) {
    const res = await fetch(BASE + path);
    if (!res.ok) fail(`${path} answered ${res.status}`);
  }
  const health = await json("/healthz");
  const config = await json("/api/config");
  if (typeof health.version !== "string" || typeof health.commit !== "string") {
    fail("/healthz doesn't report the version and commit");
  }
  if (health.contractVersion !== config.contractVersion) {
    fail("/healthz and /api/config disagree on the contract version");
  }
  const { tracks } = await json("/api/catalog/search?q=&limit=5");
  if (!tracks?.length) fail("catalog search returned no tracks");
  console.log(
    `✓ pages, health and catalog (contract ${config.contractVersion}, build ${health.version} · ${health.commit})`
  );
  return { contractVersion: config.contractVersion, track: tracks[0] };
}

function connect() {
  const socket = io(BASE, { transports: ["websocket"], forceNew: true });
  const snapshots = [];
  socket.on("room-snapshot", s => snapshots.push(s));
  const until = predicate =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("timed out waiting for a snapshot")),
        TIMEOUT_MS
      );
      const check = () => {
        const hit = snapshots.findLast(predicate);
        if (!hit) return;
        clearTimeout(timer);
        socket.off("room-snapshot", check);
        resolve(hit);
      };
      socket.on("room-snapshot", check);
      check();
    });
  const call = async (event, payload) => {
    const reply = await socket.timeout(TIMEOUT_MS).emitWithAck(event, payload);
    if (!reply.ok) fail(`${event}: ${reply.code} ${reply.message}`);
    return reply.data;
  };
  return { socket, until, call };
}

async function main() {
  const { contractVersion, track } = await checkHttp();
  const base = { contractVersion };

  const admin = connect();
  const { hostToken } = await admin.call("set-pin", { pin: "246810" });
  await admin.call("join", { ...base, screen: "admin", hostToken });
  const { roomCode } = await admin.call("resync", {});

  const tv = connect();
  await tv.call("join", { ...base, screen: "tv", roomCode });

  const phone = connect();
  await phone.call("join", {
    ...base,
    screen: "phone",
    roomCode,
    name: "Smoke",
  });
  await phone.call("add-song", { actionId: actionId(), trackId: track.id });
  await tv.until(s => s.currentItem?.track.id === track.id);
  console.log(`✓ room ${roomCode}: a phone queued "${track.title}"`);

  await tv.until(s => s.phase.phase === "song");
  await admin.call("playback", { actionId: actionId(), action: "pause" });
  await tv.until(s => s.phase.clock?.rate === 0);
  await admin.call("skip", { actionId: actionId() });
  await tv.until(s => s.phase.phase !== "song");
  console.log("✓ host paused and skipped");

  for (const c of [tv, phone, admin]) c.socket.close();
}

main().catch(error => fail(error.message));
