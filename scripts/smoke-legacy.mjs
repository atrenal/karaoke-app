// Smoke test for the existing app (server.js + Next) without a Jellyfin server:
// pages and /api/config respond, then a phone joins, queues a song, it auto-plays,
// pauses, and is skipped. Run against a started app:  node scripts/smoke-legacy.mjs
// (BASE_URL defaults to http://localhost:3000; server.js itself assumes port 3000).
import { io } from "socket.io-client";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TIMEOUT_MS = 15_000;

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function waitFor(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for ${event}`)),
      TIMEOUT_MS
    );
    socket.on(event, payload => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function checkHttp() {
  for (const path of ["/", "/tv", "/admin"]) {
    const res = await fetch(BASE + path);
    if (res.status !== 200) fail(`GET ${path} returned ${res.status}`);
    console.log(`✓ GET ${path} 200`);
  }
  const config = await (await fetch(`${BASE}/api/config`)).json();
  if (config.contractVersion !== 1)
    fail(`/api/config contractVersion = ${config.contractVersion}`);
  console.log("✓ GET /api/config has contractVersion 1");
}

async function checkSocketFlow() {
  const tv = io(BASE, { query: { client: "tv" }, transports: ["websocket"] });
  const phone = io(BASE, {
    query: { client: "mobile" },
    transports: ["websocket"],
  });
  const errors = [];
  phone.on("error", e => errors.push(e));

  tv.emit("join-session", {
    sessionId: "main-session",
    userName: "TV Display",
  });
  const joined = waitFor(phone, "session-updated");
  phone.emit("join-session", { sessionId: "main-session", userName: "Smoke" });
  await joined;
  console.log("✓ phone joined the session");

  const started = waitFor(
    tv,
    "song-started",
    item => item?.mediaItem?.id === "smoke-1"
  );
  phone.emit("add-song", {
    mediaItem: {
      id: "smoke-1",
      title: "Smoke Test",
      artist: "CI",
      duration: 30,
      streamUrl: "/api/stream/smoke-1",
    },
  });
  await started;
  console.log("✓ first song auto-started on the TV");

  const paused = waitFor(
    tv,
    "playback-state-changed",
    s => s?.isPlaying === false
  );
  phone.emit("playback-control", {
    action: "pause",
    userId: "smoke",
    timestamp: new Date(),
  });
  await paused;
  console.log("✓ pause reached the TV");

  const ended = waitFor(tv, "song-ended");
  phone.emit("skip-song");
  await ended;
  console.log("✓ skip ended the song");

  if (errors.length) fail(`socket errors: ${JSON.stringify(errors)}`);
  tv.close();
  phone.close();
}

try {
  await checkHttp();
  await checkSocketFlow();
  console.log("Legacy app smoke passed");
  process.exit(0);
} catch (error) {
  fail(error.message);
}
