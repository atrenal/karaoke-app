import { defineConfig, devices } from "@playwright/test";
import { defineBddConfig } from "playwright-bdd";
import { PORT } from "./e2e/support/party";

// Every scenario shares the server's one room (each starts by emptying it), so the
// suite runs on one worker. Mock songs and KARAOKE_TIME_SCALE keep it quick; no
// media server or secrets are needed.
const steps = ["e2e/steps/*.ts"];
const suite = (name: string, features: string[]) =>
  defineBddConfig({
    outputDir: `.features-gen/${name}`,
    features: features.map(f => `e2e/features/${f}.feature`),
    steps,
  });

const SUITES = {
  phone: [
    "session-management",
    "song-search",
    "queue-management",
    "favorites-history",
  ],
  party: ["multi-user", "fair-rotation"],
  tv: ["tv-display", "full-playback"],
  host: [
    "admin-controls",
    "admin-playback-sync",
    "playback-controls",
    "host-queue-controls",
  ],
};

export default defineConfig({
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "html",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
    trace: "on-first-retry",
    // Optional: a Chromium already on the machine instead of Playwright's download.
    launchOptions: process.env.E2E_CHROMIUM_PATH
      ? { executablePath: process.env.E2E_CHROMIUM_PATH }
      : {},
  },
  timeout: 90_000,
  expect: { timeout: 10_000 },
  projects: Object.entries(SUITES).map(([name, features]) => ({
    name,
    testDir: suite(name, features),
  })),
  webServer: {
    // A fresh database each run; the first scenario sets the host PIN.
    command: `rm -rf .e2e && ${process.env.CI ? "npm start" : "npm run dev"}`,
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(PORT),
      KARAOKE_DB: ".e2e/karaoke.db",
      KARAOKE_TIME_SCALE: "0.2",
    },
  },
});
