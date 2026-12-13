// Self-test for an install: boots a second, throwaway party server on its own
// temporary database and port, runs the party smoke test against it (pages, health,
// catalog, the demo song's audio, a phone queueing a song, host pause and skip),
// then shuts it down. The real party and its database are never touched.
//
//   docker run --rm karaoke-party:local node scripts/self-test.mjs   (the image)
//   node scripts/self-test.mjs                                        (a checkout, after npm run build)
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = process.env.SELF_TEST_PORT ?? "3999";
const BASE = `http://127.0.0.1:${PORT}`;
const BOOT_TIMEOUT_MS = 60_000;

const dataDir = mkdtempSync(join(tmpdir(), "karaoke-self-test-"));
const server = spawn(process.execPath, ["packages/server/src/main.ts"], {
  cwd: ROOT,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT,
    KARAOKE_DB: join(dataDir, "karaoke.db"),
    KARAOKE_TIME_SCALE: "0.05",
    // The throwaway server picks its own PIN; the real one's hash doesn't apply.
    ADMIN_PIN_HASH: "",
  },
});
let log = "";
server.stdout.on("data", chunk => (log += chunk));
server.stderr.on("data", chunk => (log += chunk));

function finish(code, message) {
  server.kill("SIGTERM");
  rmSync(dataDir, { recursive: true, force: true });
  if (code !== 0) console.error(`✗ ${message}\n--- server log ---\n${log}`);
  else console.log(`✓ ${message}`);
  process.exit(code);
}

async function waitForHealth() {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) finish(1, "the server exited at boot");
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise(r => setTimeout(r, 500));
  }
  finish(
    1,
    `the server didn't answer /healthz within ${BOOT_TIMEOUT_MS / 1000} s`
  );
}

async function checkDemoAudio() {
  const res = await fetch(`${BASE}/demo/demo-song.mp3`);
  const bytes = (await res.arrayBuffer()).byteLength;
  if (!res.ok || bytes < 10_000) {
    finish(1, `the demo song's audio answered ${res.status} (${bytes} bytes)`);
  }
  console.log(`✓ demo song audio (${Math.round(bytes / 1024)} KB)`);
}

function runSmoke() {
  return new Promise(resolve => {
    const smoke = spawn(
      process.execPath,
      [join(ROOT, "scripts", "smoke-party.mjs")],
      { cwd: ROOT, stdio: "inherit", env: { ...process.env, BASE_URL: BASE } }
    );
    smoke.on("exit", code => resolve(code ?? 1));
  });
}

await waitForHealth();
await checkDemoAudio();
const code = await runSmoke();
finish(code, code === 0 ? "self-test passed" : "the party smoke test failed");
