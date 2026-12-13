// Which build is running: the app version and the git commit it was built from.
// The image gets the commit from the GIT_COMMIT build argument; running from a
// checkout, it's read from git (or reported as "unknown"). Shown by /healthz and the
// host screen, so a deploy can be checked against the commit you meant to ship.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type BuildInfo = { version: string; commit: string };

const COMMIT_LENGTH = 7;
const UNKNOWN = "unknown";

const shorten = (commit: string) => commit.trim().slice(0, COMMIT_LENGTH);

function packageVersion(): string {
  try {
    // A path, not a URL object: test environments swap the global URL class.
    const here = dirname(fileURLToPath(import.meta.url));
    const file = join(here, "..", "..", "..", "package.json");
    const { version } = JSON.parse(readFileSync(file, "utf8"));
    return typeof version === "string" ? version : UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

function gitCommit(): string {
  try {
    const out = execFileSync("git", ["rev-parse", "HEAD"], {
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    });
    return String(out).trim() || UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

/** APP_VERSION and GIT_COMMIT win when set; otherwise package.json and git. */
export function readBuildInfo(env: NodeJS.ProcessEnv = process.env): BuildInfo {
  const commit = env.GIT_COMMIT?.trim() || gitCommit();
  return {
    version: env.APP_VERSION?.trim() || packageVersion(),
    commit: commit === UNKNOWN ? UNKNOWN : shorten(commit),
  };
}
